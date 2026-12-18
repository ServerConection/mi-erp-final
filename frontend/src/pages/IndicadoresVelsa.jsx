import { useEffect, useState, useMemo, useCallback, useRef, useContext, createContext } from "react";
import * as XLSX from 'xlsx';
import { KpiCard180, KpiMini } from "../components/kpi";
import { useCargaDiferida, EstilosCarga, BarraCarga } from "../components/FeedbackCarga";
import TablaKpiComercial from "../components/TablaKpiComercial";
import EfectividadDiaria from "../components/EfectividadDiaria";
import { fetchConSesion } from "../utils/sesion";
import { registrarFiltrosModulo, usarAuditoriaModulo } from '../utils/registrarAccesoModulo.js';
import TablaOrigenesEtapas from '../components/TablaOrigenesEtapas';
import SeccionPlegable from '../components/SeccionPlegable';
import SelectorBuscable from '../components/SelectorBuscable';
import MapaCalor180 from '../components/MapaCalor180';
import { Inbox, CircleCheck, Wrench, Trash2, Target, Users, Telescope } from 'lucide-react';
import { TOOLTIPS_INDICADORES as TIP } from "../utils/indicadoresTooltips";
import { calcularStatsIndicadores } from "../utils/indicadoresStats";
import { ValorBarra } from "../utils/etiquetaBarra";
import { colorEtapaEmbudo } from "../utils/embudoColores";
import { 
  BarChart, Bar, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, FunnelChart, Funnel, Cell, ReferenceLine, LabelList, Legend
} from 'recharts';

// % de participación por categoría de plan (servicios adicionales no suman al total: son complementos)
const pctPlan = (n, total) => (total > 0 ? `${((Number(n || 0) / total) * 100).toFixed(1)}%` : '0.0%');

// Contexto para saber si un gráfico está en modo expandido (modal)
const ExpandedCtx = createContext({ isExpanded: false, modalHeight: 500 });

const formatFechaCorta = (fechaStr) => {
  if (!fechaStr || typeof fechaStr !== 'string') return fechaStr;
  const partes = fechaStr.split('T')[0].split('-');
  return `${partes[2]}`; 
};

const getFechaHoyEcuador = () => {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });
};

// Primer día del mes actual (YYYY-MM-01). La primera consulta abre en "todo el
// mes" para calentar el caché del servidor (la data cambia cada ~10 min).
const getPrimerDiaMesEcuador = () => getFechaHoyEcuador().slice(0, 8) + '01';

const calcularDiasFiltro = (fechaDesde, fechaHasta) => {
  if (!fechaDesde || !fechaHasta) return 30;
  const desde = new Date(fechaDesde + 'T00:00:00');
  const hasta  = new Date(fechaHasta  + 'T00:00:00');
  const diff   = Math.round((hasta - desde) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff + 1);
};

const diasDelMes = (fechaDesde) => {
  if (!fechaDesde) return 30;
  const d = new Date(fechaDesde + 'T00:00:00');
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
};

const metaDinamica = (metaMensual, fechaDesde, fechaHasta) => {
  const dias  = calcularDiasFiltro(fechaDesde, fechaHasta);
  const total = diasDelMes(fechaDesde);
  return Math.floor((metaMensual * dias) / total);
};

// ─────────────────────────────────────────────────────────────────────────────
// METAS COMERCIALES VELSA
// ─────────────────────────────────────────────────────────────────────────────
// MISMA ESTRUCTURA que METAS_COMERCIALES de Novonet (Indicadores.jsx), para que
// los dos dashboards se lean igual y se cambien en un solo lugar por empresa.
//
// CALIBRACIÓN (2026-08-18) — actualizado con el archivo oficial de gerencia
// "metas y control diario velsa.xlsx" (hoja "meta velsa", fila TOTAL VELSA;
// columnas "Pto"), que reemplaza la calibración anterior basada en el export
// de Bitrix del 17-ago.
//
// Fila TOTAL VELSA (meta velsa!D28:V28), redondeada al entero:
//     leads totales      2.749,09  → 2.749
//     gestionables        1.512,00 → 1.512   (55% de leads totales)
//     % gest/totales      55%        efect/leads totales 23%   efect/gestion 50%
//     % descarte                    27%
//     ingresos totales jotform (Pto)   755,99 → 756
//     activas totales (Pto = 85% de ingresos jotform)  642,60 → 643
//     tasa instalación   85%
//
// La columna "Ingresos CRM" (O) viene en 0 en el archivo (no se llena aparte);
// se sigue la misma convención de la calibración anterior de igualarla al
// ingreso total Jotform. Igual con "Activa Mes" / "Activas Backlog" (R y S),
// que vienen en 0 sin desglose — se deja todo el objetivo en el total
// (activasTotal) y backlog en 0. CONFIRMAR con gerencia si quieren desglose.
//
// Diario (hoja "control diario velsa", fila TOTAL VELSA, Pto):
//     Ingresos Jot Lead día   29,08 → 29   (756 / 26 días hábiles)
// Tarjeta/3ra edad/Planes 150-200 vienen de la nota "Meta %" de la hoja
// (35% / 15% / 15%), antes 30% / 15% / 15%.
const METAS_COMERCIALES_VELSA = {
  leadsTotales:      2749,
  gestionables:      1512,
  pctGestionables:  '55%',    // 1512 / 2749
  efectVsLeads:     '23%',
  efectVsGestion:   '50%',
  descarte:         '27%',
  ingresosCRM:        756,
  ingresosCRMDia:      29,    // 756 / 26 días hábiles
  ingresosJotDia:      29,
  ingresosJotSeg:       0,
  ingresosTotJot:     756,
  activasMes:         643,    // sin desglose en el archivo — CONFIRMAR
  activasBacklog:       0,    // sin desglose en el archivo — CONFIRMAR
  activasTotal:       643,    // 85% de 756 (Pto de ACTIVAS TOTALES)
  tasaInstalacion:  '85%',
  tarjeta:          '35%',
  terceraEdad:      '15%',
  planesHasta600:   '15%',
};

// ======================================================
// MODAL FULLSCREEN PARA GRÁFICAS
// ======================================================
function ChartModal({ open, onClose, title, children }) {
  useEffect(() => {
    if (!open) return;
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      style={{ animation: 'fadeIn 0.2s ease' }}
      onClick={onClose}
    >
      <style>{`@keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }`}</style>
      <div
        className="rounded-2xl border border-orange-300 shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden"
        style={{ backgroundColor: '#ffffff', animation: 'slideUp 0.25s ease' }}
        onClick={e => e.stopPropagation()}
      >
        <style>{`@keyframes slideUp { from { transform: translateY(20px); opacity:0 } to { transform: translateY(0); opacity:1 } }`}</style>
        <div className="flex justify-between items-center px-6 py-4 border-b border-orange-200">
          <span className="text-[11px] font-black text-orange-600 uppercase tracking-widest italic">{title}</span>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 text-xl font-black transition-colors w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100"
          >✕</button>
        </div>
        <div className="flex-1 p-6 overflow-auto flex flex-col" style={{ minHeight: 400 }}>
          {children}
        </div>
        <div className="px-6 py-3 border-t border-orange-900/20 text-center">
          <span className="text-[9px] text-slate-600 uppercase tracking-widest">PRESIONA ESC O CLICK FUERA PARA CERRAR</span>
        </div>
      </div>
    </div>
  );
}

// ======================================================
// WRAPPER CLICKEABLE PARA GRÁFICAS
// ======================================================
function ExpandableChart({ title, className = "", modalHeight = 500, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={`${className} cursor-zoom-in relative group`} onClick={() => setOpen(true)}>
        {children}
        <div className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 transition-opacity bg-orange-500/20 hover:bg-orange-500/30 text-orange-300 text-[8px] font-black px-2 py-1 rounded-lg border border-orange-500/30 backdrop-blur-sm pointer-events-none">
          ⛶ EXPANDIR
        </div>
      </div>
      <ChartModal open={open} onClose={() => setOpen(false)} title={title}>
        <ExpandedCtx.Provider value={{ isExpanded: true, modalHeight }}>
          {children}
        </ExpandedCtx.Provider>
      </ChartModal>
    </>
  );
}

// Wrapper de área de gráfica:
// - Vista normal  → altura fija h px
// - Modal expandido → altura modalHeight (explícita en px para que ResponsiveContainer funcione)
function ChartArea({ h = 300, children }) {
  const { isExpanded, modalHeight } = useContext(ExpandedCtx);
  return <div style={{ height: isExpanded ? modalHeight : h }}>{children}</div>;
}

/** Multi-select dropdown para Campaña/Origen */
function MultiSelectCanal({ value = [], onChange, options = [], accentColor = "orange", placeholder = "TODAS LAS CAMPAÑAS", searchable = false }) {
  const [open, setOpen] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);
  const toggle = (opt) => {
    if (value.includes(opt)) onChange(value.filter(v => v !== opt));
    else onChange([...value, opt]);
  };
  const normalizarBusqueda = (texto) => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const opcionesVisibles = searchable && busqueda.trim()
    ? options.filter(opt => normalizarBusqueda(opt).includes(normalizarBusqueda(busqueda.trim())))
    : options;
  const btnCls = `w-full text-left bg-white border border-slate-300 rounded-lg px-3 py-[9px] text-[9px] font-bold text-slate-900 flex justify-between items-center gap-1 hover:border-${accentColor}-300 transition-colors`;
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(o => !o)} className={btnCls}>
        <span className="min-w-0 break-words">{value.length === 0 ? placeholder : value.length === 1 ? value[0] : `${value.length} SELECCIONADAS`}</span>
        <span className="text-slate-500 text-[8px] shrink-0">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-stone-200 rounded-xl shadow-xl max-h-52 overflow-y-auto">
          {searchable && (
            <div className="sticky top-0 bg-white z-20 p-2 border-b border-stone-100">
              <input
                autoFocus
                type="search"
                value={busqueda}
                onChange={e => setBusqueda(e.target.value)}
                placeholder="BUSCAR ASESOR..."
                className="w-full rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-[9px] font-bold text-stone-700 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
              />
            </div>
          )}
          {value.length > 0 && (
            <button onClick={() => onChange([])} className="w-full text-left px-3 py-2 text-[8px] font-black text-red-500 hover:bg-red-50 border-b border-stone-100 uppercase">
              ✕ Limpiar selección
            </button>
          )}
          {opcionesVisibles.map((opt, i) => (
            <label key={i} className="flex items-center gap-2 px-3 py-2 hover:bg-stone-50 cursor-pointer text-[9px] font-bold text-stone-700 border-b border-stone-50 last:border-0">
              <input type="checkbox" checked={value.includes(opt)} onChange={() => toggle(opt)}
                className={`accent-${accentColor}-500 w-3 h-3 shrink-0`} />
              <span className="break-words">{opt}</span>
            </label>
          ))}
          {opcionesVisibles.length === 0 && <div className="px-3 py-3 text-[9px] text-stone-400 uppercase">Sin coincidencias</div>}
        </div>
      )}
    </div>
  );
}

const nombresCanonicosVelsa = {
  'byron vistin cunez': 'BYRON FERNANDO VISTIN CUÑEZ',
  'byron fernando vistin cunez': 'BYRON FERNANDO VISTIN CUÑEZ',
  'damian viera': 'DAMIAN ARIEL VIERA JACOME',
  'damian ariel viera jacome': 'DAMIAN ARIEL VIERA JACOME',
  'karina torres': 'KARINA MARICELA TORRES AMAGUAÑA',
  'karina maricela torres amaguana': 'KARINA MARICELA TORRES AMAGUAÑA',
  'melany mayerli guano santin': 'MELANY MAYERLI GUAÑO SANTIN',
  'melany mayerly guano santin': 'MELANY MAYERLI GUAÑO SANTIN',
  'rossana alvarado cruz': 'ROSSANNA MARIBEL ALVARADO CRUZ',
  'rossanna alvarado cruz': 'ROSSANNA MARIBEL ALVARADO CRUZ',
  'rossanna alvarado': 'ROSSANNA MARIBEL ALVARADO CRUZ',
  'rossanna maribel alvarado cruz': 'ROSSANNA MARIBEL ALVARADO CRUZ',
};

// ======================================================
// COMPONENTE PRINCIPAL
// ======================================================

// ======================================================
// DATA VISOR — tabla colapsable de datos raw
// ======================================================
const CAMPOS_PLAN_JOTFORM = [
  ["PLAN_CASA", "HOME"], ["PLAN_PYME", "PYME"], ["PLAN_PROFESIONAL", "PRO"],
  ["PLAN_HOGAR_ADULTO_MAYOR", "ADULTO MAYOR"], ["PLAN_PYME_CORP", "PYME CORP"],
  ["PLAN_GAMER", "GAMER"], ["PLAN_CENTRO_RED_COMERCIAL", "GAMER"],
];

const normalizarFilaDetalleJotform = (fila = {}) => {
  const plan = CAMPOS_PLAN_JOTFORM.find(([campo]) => String(fila[campo] ?? "").trim());
  const textoPlan = plan ? String(fila[plan[0]]) : "";
  const velocidad = textoPlan.match(/\d+(?:[.,]\d+)?\s*(?:mbps?|megas?|gbps?)/i)?.[0] || "";
  const salida = {};
  const camposPlan = new Set(CAMPOS_PLAN_JOTFORM.map(([campo]) => campo));
  let agregoPlanConsolidado = false;

  Object.entries(fila).forEach(([campo, valor]) => {
    if (campo === "FECHA_CREADO_JOT" || campo === "OBSERVACION_TELCOS") return;
    if (campo === "ASESOR_JOTFORM") campo = "ASESOR_USUARIO";
    if (camposPlan.has(campo)) {
      if (!agregoPlanConsolidado) {
        salida.TIPO_PLAN = fila.TIPO_PLAN || plan?.[1] || "";
        salida.VELOCIDAD = fila.VELOCIDAD || velocidad;
        salida.EMPAQUETADO = fila.EMPAQUETADO || fila.SERVICIO_EMPAQUETADO || "";
        salida.SERVICIO_ADICIONAL_FACTURADO = fila.SERVICIO_ADICIONAL_FACTURADO || fila.SERVICIO_ADICIONAL || "";
        agregoPlanConsolidado = true;
      }
      return;
    }
    if (campo === "NOVEDADES_ATC") {
      salida[campo] = valor || fila.OBSERVACION_TELCOS || "";
      return;
    }
    salida[campo] = valor;
    if (campo === "COD_ASESOR_JOT" && !Object.prototype.hasOwnProperty.call(fila, "ASESOR_USUARIO") && !Object.prototype.hasOwnProperty.call(fila, "ASESOR_JOTFORM")) {
      salida.ASESOR_USUARIO = "";
    }
  });

  if (!agregoPlanConsolidado) {
    const antesFormaPago = {};
    Object.entries(salida).forEach(([campo, valor]) => {
      if (campo === "FORMA_PAGO") {
        antesFormaPago.TIPO_PLAN = fila.TIPO_PLAN || plan?.[1] || "";
        antesFormaPago.VELOCIDAD = fila.VELOCIDAD || velocidad;
        antesFormaPago.EMPAQUETADO = fila.EMPAQUETADO || fila.SERVICIO_EMPAQUETADO || "";
        antesFormaPago.SERVICIO_ADICIONAL_FACTURADO = fila.SERVICIO_ADICIONAL_FACTURADO || fila.SERVICIO_ADICIONAL || "";
      }
      antesFormaPago[campo] = valor;
    });
    return antesFormaPago;
  }
  return salida;
};

// onToggle(abierto): avisa al padre al abrir/cerrar (carga bajo demanda, 2026-12-18).
// estadoCarga: 'pendiente' (aún no se pidió) | 'cargando' | undefined (datos listos).
function DataVisor({ title, data = [], onDownload, color = "bg-slate-600", filtroBadge = null, onToggle = null, estadoCarga }) {
  const [open, setOpen] = useState(false);
  const esDetalleJotform = title.includes("DETALLE BASE JOTFORM");
  const dataVisible = esDetalleJotform ? data.map(normalizarFilaDetalleJotform) : data;
  const cols = dataVisible.length > 0 ? Object.keys(dataVisible[0]) : [];
  const etiquetasJotform = {
    ETAPA: "ETAPA BITRIX",
    FECHA_CREACION: "FECHA DE CREACIÓN BITRIX",
    ASESOR: "ASESOR RESPONSABLE BITRIX",
    FECHA_CREACION_JOT: "FECHA DE CREACIÓN JOTFORM",
    FECHA_ASIGNACION: "FECHA DE ASIGNACIÓN",
    COD_ASESOR_JOT: "CÓDIGO ASESOR JOTFORM",
    ASESOR_USUARIO: "ASESOR USUARIO",
    SERVICIO_ADICIONAL_FACTURADO: "SERVICIO ADICIONAL (FACTURADO)",
    OBSERVACION: "OBSERVACIÓN DE LA VENTA",
  };
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
      <div className={`${color} text-white px-5 py-3 flex justify-between items-center`}>
        <button onClick={() => setOpen(o => { const nuevo = !o; onToggle?.(nuevo); return nuevo; })} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest hover:opacity-80 transition-opacity">
          <span>{open ? '▼' : '▶'}</span>
          {title}
          {filtroBadge}
          <span className="bg-white/20 px-2 py-0.5 rounded-full text-[8px] ml-1">
            {estadoCarga === 'cargando' ? 'CARGANDO...' : estadoCarga === 'pendiente' ? 'ABRIR PARA CARGAR' : `${data.length} REGISTROS`}
          </span>
        </button>
        {onDownload && (
          <button onClick={onDownload} className="bg-white/20 hover:bg-white/30 px-3 py-1 rounded-lg text-[9px] font-black uppercase transition-all border border-white/20">
            ↓ EXCEL
          </button>
        )}
      </div>
      {open && (
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          {estadoCarga === 'cargando' || estadoCarga === 'pendiente' ? (
            <div className="text-center py-8 text-[10px] text-slate-400 uppercase font-bold">Cargando registros...</div>
          ) : data.length === 0 ? (
            <div className="text-center py-8 text-[10px] text-slate-400 uppercase font-bold">Sin datos para el período seleccionado</div>
          ) : (
            <table className="w-full text-[8px] font-mono">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-800 text-white">
                  {cols.map(c => (
                    <th key={c} className="px-2 py-1.5 text-left font-black uppercase whitespace-nowrap border-r border-slate-700 last:border-0">{esDetalleJotform ? (etiquetasJotform[c] || c) : c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataVisible.map((row, i) => {
                  const etapaBitrix = String(row.ETAPA || "").trim().toUpperCase();
                  const requiereRevision = esDetalleJotform && etapaBitrix !== "VENTA SUBIDA";
                  return (
                  <tr key={i} title={requiereRevision ? "Revisar: la etapa Bitrix no es VENTA SUBIDA o no existe" : undefined} className={requiereRevision ? "bg-red-100 hover:bg-red-200" : (i % 2 === 0 ? "bg-white" : "bg-slate-50")}>
                    {cols.map(c => (
                      <td key={c} className="px-2 py-1 border-r border-slate-100 last:border-0 whitespace-nowrap text-slate-700 max-w-[160px] truncate">
                        {row[c] != null ? String(row[c]) : '—'}
                      </td>
                    ))}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

// ======================================================
// DAILY MONITORING TABLE — control operativo diario
// ======================================================
function DailyMonitoringTable({ title, data = [], hasScroll = false }) {
  const tdB = "text-right px-3 py-1.5 border-r border-slate-200 last:border-0 tabular-nums";
  const th  = "px-3 py-2 text-right font-black text-[8px] uppercase tracking-wider border-r border-slate-300 last:border-0 whitespace-nowrap";
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden">
      <div className="bg-slate-800 text-white px-5 py-3">
        <h3 className="text-[10px] font-black uppercase tracking-widest">{title}</h3>
      </div>
      <div className={hasScroll ? "overflow-x-auto max-h-80 overflow-y-auto" : "overflow-x-auto"}>
        {data.length === 0 ? (
          <div className="text-center py-8 text-[10px] text-slate-400 uppercase font-bold">Sin datos de monitoreo</div>
        ) : (
          <table className="w-full text-[9px]">
            <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-300">
              <tr>
                <th className="px-3 py-2 text-left font-black text-[8px] uppercase tracking-wider border-r border-slate-300 whitespace-nowrap">NOMBRE</th>
                <th className={th}>LEADS MES</th>
                <th className={th}>LEADS HOY</th>
                <th className={th}>CRM MES</th>
                <th className={th}>CRM HOY</th>
                <th className={th}>V.SUB CRM</th>
                <th className={th}>JOT HOY</th>
                <th className={th}>ACTIVOS HOY</th>
                <th className={th}>DESCARTE%</th>
                <th className={th}>TARJETA%</th>
                <th className={th}>EFECT%</th>
              </tr>
            </thead>
            <tbody>
              {data.map((row, i) => {
                const efect = Number(row.v_subida_jot_hoy || 0) > 0 && Number(row.real_dia_leads || 0) > 0
                  ? ((Number(row.v_subida_jot_hoy) / Number(row.real_dia_leads)) * 100).toFixed(1)
                  : '—';
                const efectNum = parseFloat(efect);
                return (
                  <tr key={i} className={i % 2 === 0 ? "bg-white hover:bg-slate-50" : "bg-slate-50 hover:bg-slate-100"}>
                    <td className="px-3 py-1.5 font-black text-slate-800 border-r border-slate-200 whitespace-nowrap max-w-[160px] truncate">{row.nombre_grupo || '—'}</td>
                    <td className={tdB}>{row.real_mes_leads ?? '—'}</td>
                    <td className={`${tdB} font-black text-violet-700`}>{row.real_dia_leads ?? '—'}</td>
                    <td className={tdB}>{row.crm_acumulado ?? '—'}</td>
                    <td className={tdB}>{row.crm_dia ?? '—'}</td>
                    <td className={`${tdB} text-blue-600 font-black`}>{row.v_subida_crm_hoy ?? '—'}</td>
                    <td className={`${tdB} text-emerald-600 font-black`}>{row.v_subida_jot_hoy ?? '—'}</td>
                    <td className={tdB}>{row.activos_jot_hoy ?? '—'}</td>
                    <td className={`${tdB} ${Number(row.real_descarte || 0) > 30 ? 'text-red-500 font-black' : 'text-slate-600'}`}>{row.real_descarte != null ? `${Number(row.real_descarte).toFixed(1)}%` : '—'}</td>
                    <td className={tdB}>{row.real_tarjeta != null ? `${Number(row.real_tarjeta).toFixed(1)}%` : '—'}</td>
                    <td className={`${tdB} font-black ${!isNaN(efectNum) ? (efectNum >= 30 ? 'text-emerald-600' : efectNum >= 15 ? 'text-amber-500' : 'text-red-500') : 'text-slate-400'}`}>
                      {efect !== '—' ? `${efect}%` : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-800 text-white sticky bottom-0">
              <tr>
                <td className="px-3 py-1.5 font-black text-[8px] uppercase border-r border-slate-700">TOTAL</td>
                {['real_mes_leads','real_dia_leads','crm_acumulado','crm_dia','v_subida_crm_hoy','v_subida_jot_hoy','activos_jot_hoy'].map(f => (
                  <td key={f} className="text-right px-3 py-1.5 font-black border-r border-slate-700 tabular-nums">
                    {data.reduce((a,r) => a + Number(r[f]||0), 0)}
                  </td>
                ))}
                <td className="text-right px-3 py-1.5 text-slate-400 border-r border-slate-700">—</td>
                <td className="text-right px-3 py-1.5 text-slate-400 border-r border-slate-700">—</td>
                <td className="text-right px-3 py-1.5 text-slate-400">—</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

export default function ReporteVelsa() {
  usarAuditoriaModulo('INDICADORES', useEffect, 'VELSA');
  const [tabActiva, setTabActiva] = useState("GENERAL");
  const [loading, setLoading] = useState(false);
  // Indicador de carga diferido: solo aparece si la consulta pasa de 250 ms.
  const cargandoVisible = useCargaDiferida(loading);
  const [refreshing, setRefreshing] = useState(false);   // ← botón "Forzar Refresh"
  const abortRef = useRef(null);
  const abortCRMRef = useRef(null);   // ← ref independiente para fetchDetalleCRMData
  const prefetchRef = useRef(null);
  const prefetchTimerRef = useRef(null); // espera antes de precargar otras pestañas
  const [alertas, setAlertas] = useState([]);
  
  // Tablas KPI comerciales (misma estructura que Novonet)
  const [kpiComercial, setKpiComercial] = useState({ supervisores: [], asesores: [], total: null });

  const [data, setData] = useState({
    supervisores: [],
    asesores: [],
    dataCRM: [],
    dataNetlife: [],
    estadosNetlife: [],
    graficoEmbudo: [],
    graficoEmbudoPorDia: [],
    graficoBarrasDia: [],
    graficoActivacionesDia: [],
    etapasCRM: [],
    etapasJotform: [],
    porcentajeTerceraEdad: 0,
    porcentajeTarjeta: 0,
  });
  // Contador de la sección plegable "Leads por origen y etapa".
  const numOrigenes = useMemo(
    () => new Set((data.origenesEtapasDia || []).map(f => f.origen || 'SIN ORIGEN')).size,
    [data.origenesEtapasDia]
  );

  // ✅ Estado para datos CRM detallado (solo CRM, sin Jotform)
  const [dataCRMDetalle, setDataCRMDetalle] = useState([]);
  // Detalle CRM BAJO DEMANDA (2026-12-18): antes se pedía al abrir el módulo
  // junto con el dashboard (todas las filas CRM del período). Ahora solo se
  // pide al abrir "DETALLE BASE CRM" o al descargar su Excel.
  //   crmClave   → filtros con los que se cargó lo que hay en dataCRMDetalle
  //   crmAbierto → si el visor está abierto, al cambiar filtros se recarga solo
  const [crmClave, setCrmClave] = useState(null);
  const [crmCargando, setCrmCargando] = useState(false);
  const crmAbiertoRef = useRef(false);
  const [crmVersion, setCrmVersion] = useState(0); // sube con "Forzar refresh"

  const [monitoreoData, setMonitoreoData] = useState({
    supervisores: [],
    asesores: []
  });

  const [reporte180Data, setReporte180Data] = useState({
    kpis: { ingresos_jot: 0, ventas_activas: 0, pct_descarte: 0, pct_efectividad: 0, pct_tercera_edad: 0 },
    embudoCRM: [],
    embudoJotform: [],
    mapaCalor: [],
  });


  const [filtros, setFiltros] = useState({
    fechaDesde: getPrimerDiaMesEcuador(),
    fechaHasta: getFechaHoyEcuador(),
    asesor: [],
    supervisor: "",
    estadoNetlife: "",
    estadoRegularizacion: "",
    etapaCRM: "",
    etapaJotform: "",
    canal: [],
    origen: [],
    idBitrix: "",
    gestionables: "",
    fechaActivacionDesde: "",
    fechaActivacionHasta: "",
  });

  // filtrosAplicados = los que realmente usa la consulta; solo se actualizan al presionar "APLICAR FILTROS"
  const [filtrosAplicados, setFiltrosAplicados] = useState({
    fechaDesde: getPrimerDiaMesEcuador(),
    fechaHasta: getFechaHoyEcuador(),
    asesor: [],
    supervisor: "",
    estadoNetlife: "",
    estadoRegularizacion: "",
    etapaCRM: "",
    etapaJotform: "",
    canal: [],
    origen: [],
    idBitrix: "",
    gestionables: "",
    fechaActivacionDesde: "",
    fechaActivacionHasta: "",
  });

  const [apiError, setApiError] = useState(null);

  const [filtros180, setFiltros180] = useState({
    fechaDesde: getPrimerDiaMesEcuador(),
    fechaHasta: getFechaHoyEcuador(),
    asesor: "",
    supervisor: "",
    estadoNetlife: "",
    estadoRegularizacion: "",
    etapaCRM: "",
    etapaJotform: "",
    fechaActivacionDesde: "",
    fechaActivacionHasta: "",
  });
  // Filtros del último "Aplicar" que llegó bien: el mapa de calor usa estos y no
  // los que el usuario está editando todavía (2026-12-18).
  const [filtrosAplicados180, setFiltrosAplicados180] = useState(filtros180);

  // ── Filtros INDEPENDIENTES para el gráfico de activaciones por fecha_activacion_date ──
  // No afectan ningún otro KPI ni el dashboard principal.
  const [filtroActiv, setFiltroActiv]           = useState({ desde: getFechaHoyEcuador(), hasta: getFechaHoyEcuador(), estado: '' });
  const [activacionesFiltradas, setActivacionesFiltradas] = useState(null); // null = usa datos del dashboard
  const [loadingActiv, setLoadingActiv]         = useState(false);

  // ── Nombres de asesores para el dropdown ─────────────────────────────────
  const nombresAsesores = useMemo(
    () => {
      const nombres = new Map();
      for (const asesor of data.asesores || []) {
        const original = String(asesor.nombre_grupo || '').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').trim().replace(/\s+/g, ' ');
        const claveOriginal = original.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
        const nombre = nombresCanonicosVelsa[claveOriginal] || original;
        const clave = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
        if (!clave) continue;
        const actual = nombres.get(clave);
        if (!actual || (actual === actual.toUpperCase() && nombre !== nombre.toUpperCase())) {
          nombres.set(clave, nombre);
        }
      }
      return [...nombres.values()].sort((a, b) => a.localeCompare(b, 'es'));
    },
    [data.asesores]
  );

  // ── Nombres de supervisores para el dropdown ──────────────────────────────
  const nombresSupervisores = useMemo(
    () => [...(data.supervisores || [])].sort((a, b) => (a.nombre_grupo > b.nombre_grupo ? 1 : -1)),
    [data.supervisores]
  );

  // ── ETAPAS_JOTFORM derivado dinámicamente de los datos reales del backend ─
  const ETAPAS_JOTFORM = useMemo(() => {
    // Usa el array plano de strings que retorna el nuevo backend
    if (data.etapasJotform && data.etapasJotform.length > 0) return data.etapasJotform;
    // Fallback: derivar de estadosNetlife si no viene etapasJotform
    return (data.estadosNetlife || []).map(e => e.estado).filter(Boolean);
  }, [data.etapasJotform, data.estadosNetlife]);

  const mostrarAlertas = (supervisores) => {
    const nuevasAlertas = [];
    const supEficienciaBaja = (supervisores || []).filter(s => Number(s.eficiencia) < 5);
    if (supEficienciaBaja.length > 0) {
      nuevasAlertas.push({ id: 1, mensaje: `⚠️ ATENCIÓN: ${supEficienciaBaja.length} SUPERVISOR(ES) CON EFICIENCIA MENOR AL 5%`, color: "bg-red-900 border-red-700", duracion: 5000 });
    }
    const supVentasBajas = (supervisores || []).filter(s => Number(s.ingresos_reales) < 2);
    if (supVentasBajas.length > 0) {
      nuevasAlertas.push({ id: 2, mensaje: `📉 ${supVentasBajas.length} SUPERVISOR(ES) CON MENOS DE 2 VENTAS JOT: ${supVentasBajas.map(s => s.nombre_grupo).join(", ")}`, color: "bg-orange-900 border-orange-700", duracion: 7000 });
    }
    if (nuevasAlertas.length > 0) {
      setAlertas(nuevasAlertas);
      nuevasAlertas.forEach(a => setTimeout(() => setAlertas(prev => prev.filter(x => x.id !== a.id)), a.duracion));
    }
  };

  // Pre-fetch silencioso: calienta el caché del servidor para monitoreo y reporte180.
  // DIFERIDO (2026-12-18): antes se lanzaba apenas llegaba el dashboard y
  // competía en la base de datos con lo que el usuario estaba esperando
  // (detalle, tablas KPI). Ahora espera 8 s de página quieta y se cancela si
  // el usuario vuelve a consultar, cambia de pestaña o sale del módulo.
  const cancelarPrefetch = useCallback(() => {
    if (prefetchTimerRef.current) { clearTimeout(prefetchTimerRef.current); prefetchTimerRef.current = null; }
    if (prefetchRef.current) { prefetchRef.current.abort(); prefetchRef.current = null; }
  }, []);

  const prefetchBackground = useCallback((filtrosActivos) => {
    cancelarPrefetch();
    prefetchTimerRef.current = setTimeout(() => {
      prefetchTimerRef.current = null;
      if (document.visibilityState !== 'visible') return; // pestaña del navegador en segundo plano
      const ctrl = new AbortController();
      prefetchRef.current = ctrl;
      const p180 = new URLSearchParams(Object.fromEntries(
        Object.entries(filtrosActivos)
          .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
      ));
      Promise.allSettled([
        fetch(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/monitoreo-diario`, { signal: ctrl.signal }),
        fetch(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/reporte180?${p180}`, { signal: ctrl.signal }),
      ]).catch(() => {});
    }, 8000);
  }, [cancelarPrefetch]);

  // Al salir del módulo no debe quedar ninguna precarga pendiente
  useEffect(() => cancelarPrefetch, [cancelarPrefetch]);

  // ── Tablas KPI comerciales de VELSA ────────────────────────────────────────
  // Mismo endpoint que Novonet, cambia solo ?empresa=VELSA.
  // Aislado: si falla, las tablas salen vacías y el resto del dashboard sigue.
  const kpiRequestRef = useRef(0);
  const fetchKpiComercial = useCallback(async (f) => {
    const requestId = ++kpiRequestRef.current;
    setKpiComercial({ supervisores: [], asesores: [], total: null });
    try {
      const p = new URLSearchParams({ empresa: 'VELSA' });
      Object.entries(f || {}).forEach(([key, value]) => {
        if (value !== '' && value != null) p.set(key, Array.isArray(value) ? value.join(',') : String(value));
      });
      const res = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/kpi-comercial?${p}`);
      const r = await res.json();
      if (requestId !== kpiRequestRef.current) return;
      setKpiComercial(r?.success ? r.data : { supervisores: [], asesores: [], total: null });
    } catch (e) {
      if (requestId !== kpiRequestRef.current) return;
      console.error('[KPI-COMERCIAL-VELSA]', e);
      setKpiComercial({ supervisores: [], asesores: [], total: null });
    }
  }, []);

  const fetchDashboard = async (filtrosOverride) => {
    cancelarPrefetch(); // una consulta nueva tiene prioridad sobre la precarga
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setLoading(true);
    try {
      const filtrosActivos = filtrosOverride || filtrosAplicados;
      fetchKpiComercial(filtrosActivos);   // fire-and-forget
      const p = new URLSearchParams(Object.fromEntries(
        Object.entries(filtrosActivos)
          .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
      ));
      // /dashboard exige JWT (verificarToken): tiene que ir con Bearer o el
      // backend responde 401 y el interceptor global cierra la sesión.
      const res = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/dashboard?${p}`, { signal: ctrl.signal });
      const result = await res.json();
      if (result.success) {
        setApiError(null);
        // ALINEADO CON NOVONET (Indicadores.jsx:564) — 2026-08-18.
        // ANTES esto era una LISTA BLANCA CERRADA de 12 claves: cualquier
        // campo nuevo que agregara el backend se perdia en silencio, porque
        // llegaba en la respuesta pero no se copiaba al estado.
        // Asi se rompieron, sin dar ningun error:
        //   · origenes           -> el combo ORIGEN mostraba "SIN OPCIONES"
        //   · planesPorCategoria -> la tabla de planes salia toda en 0
        //   · ventasActivas      -> el detalle del mes llegaba vacio
        // Novonet nunca tuvo el problema porque usa spread. Ahora Velsa hace
        // lo mismo: se copia TODA la respuesta y solo se normalizan los dos
        // numericos, para que no vuelva a pasar con el proximo campo nuevo.
        setData({
          ...result,
          porcentajeTarjeta:     Number(result.porcentajeTarjeta ?? 0),
          porcentajeTerceraEdad: Number(result.porcentajeTerceraEdad ?? 0),
        });
        mostrarAlertas(result.supervisores);
        // Pre-calentar las otras tabs en background (sin bloquear UI)
        prefetchBackground(filtrosActivos);
      } else {
        setApiError(result.error || 'Error al consultar datos. Intente de nuevo.');
        console.error("[DASHBOARD VELSA] Error API:", result.error);
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.error("Error Dashboard:", e);
        setApiError('Error de conexión. Verifique el servidor.');
      }
    }
    finally { setLoading(false); }
  };

  const fetchMonitoreo = async () => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setLoading(true);
    try {
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/monitoreo-diario`, { signal: ctrl.signal });
      const result = await res.json();
      if (result.success) setMonitoreoData(result);
    } catch (e) { if (e.name !== 'AbortError') console.error("Error Monitoreo:", e); }
    finally { setLoading(false); }
  };

  const fetchReporte180 = async (filtrosOverride) => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController(); abortRef.current = ctrl;
    setLoading(true);
    try {
      const filtrosActivos = filtrosOverride || filtros180;
      const p = new URLSearchParams(Object.fromEntries(
        Object.entries(filtrosActivos)
          .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
      ));
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/reporte180?${p}`, { signal: ctrl.signal });
      const result = await res.json();
      if (result.success) { setReporte180Data(result); setFiltrosAplicados180(filtrosActivos); }
    } catch (e) { if (e.name !== 'AbortError') console.error("Error Reporte180:", e); }
    finally { setLoading(false); }
  };

  // ✅ NUEVA FUNCIÓN: Cargar datos CRM detallado (solo CRM, sin Jotform)
  const fetchDetalleCRMData = async (filtrosOverride) => {
    // ← usa su propio ref para NO cancelar fetchDashboard cuando se llaman juntos
    if (abortCRMRef.current) abortCRMRef.current.abort();
    const ctrl = new AbortController();
    abortCRMRef.current = ctrl;
    const clave = JSON.stringify(filtrosOverride || filtrosAplicados);
    setCrmCargando(true);
    try {
      const filtrosActivos = filtrosOverride || filtrosAplicados;
      const p = new URLSearchParams(Object.fromEntries(
        Object.entries(filtrosActivos)
          .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
      ));
      const res = await fetch(
        `${import.meta.env.VITE_API_URL}/api/indicadores-velsa/detalle-crm-data?${p}`,
        { signal: ctrl.signal }
      );
      const result = await res.json();
      if (result.success) {
        setDataCRMDetalle(result.registros || []);
        setCrmClave(clave);
        console.log(`[DETALLE-CRM] Cargados ${result.registros?.length || 0} registros CRM`);
        return result.registros || [];
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.error("Error al cargar detalle CRM:", e);
      }
    } finally {
      if (abortCRMRef.current === ctrl) setCrmCargando(false);
    }
    return null;
  };

  // Devuelve el detalle CRM de los filtros aplicados; lo pide solo si hace falta.
  const asegurarDetalleCRM = async () => {
    if (crmClave === JSON.stringify(filtrosAplicados)) return dataCRMDetalle;
    return fetchDetalleCRMData(filtrosAplicados);
  };

  // Al cambiar los filtros aplicados (o tras "Forzar refresh") el detalle queda
  // viejo: se descarta y, si el visor está abierto, se vuelve a pedir.
  useEffect(() => {
    if (abortCRMRef.current) abortCRMRef.current.abort();
    setDataCRMDetalle([]);
    setCrmClave(null);
    setCrmCargando(false);
    if (crmAbiertoRef.current) fetchDetalleCRMData(filtrosAplicados);
  }, [filtrosAplicados, crmVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Fetch independiente para el gráfico de activaciones ────────────────────
  // Solo afecta al gráfico de activaciones; NO toca el dashboard principal.
  const fetchActivacionesFiltradas = async (f) => {
    setLoadingActiv(true);
    try {
      const p = new URLSearchParams();
      if (f.desde)  p.set('fechaDesde', f.desde);
      if (f.hasta)  p.set('fechaHasta', f.hasta);
      if (f.estado) p.set('estadoVenta', f.estado);
      const res    = await fetch(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/activaciones-dia?${p}`);
      const result = await res.json();
      if (result.success) setActivacionesFiltradas(result.rows || []);
    } catch (e) { console.error('[ACTIV-FILTRO-VELSA]', e); }
    finally { setLoadingActiv(false); }
  };

  // ── Helper: actualiza el estado visual de filtros; la consulta se ejecuta al presionar "APLICAR FILTROS" ─
  const updateFiltro = (campo, valor) => {
    setFiltros(prev => ({ ...prev, [campo]: valor }));
  };

  // ── Helper especial para fechas: SOLO actualiza el estado (NO consulta automáticamente) ─
  const updateFiltroFecha = (campo, valor) => {
    const nuevosFiltros = { ...filtros, [campo]: valor };
    setFiltros(nuevosFiltros);
    // ❌ REMOVIDO: fetchDashboard(nuevosFiltros);
    // ❌ REMOVIDO: fetchDetalleCRMData(nuevosFiltros);
    // ✅ Ahora solo consulta cuando hace clic en "APLICAR FILTROS"
  };

  // Click en tarjeta de JotForm: aplica el filtro inmediatamente (acción interactiva intencional)
  const handleClickTarjetaJotform = (estado) => {
    const nuevosFiltros = { ...filtros, etapaJotform: estado };
    setFiltros(nuevosFiltros);
    setFiltrosAplicados(nuevosFiltros);
    fetchDashboard(nuevosFiltros);
  };

  // ─── Informe Gerencial 360° VELSA ─────────────────────────────────────────
  const generarInforme360 = () => {
    const hoy = new Date();
    const DIAS = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
    const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const diaSemana = hoy.getDay();
    const diaActual = DIAS[diaSemana];
    const esFinDeSemana = diaSemana === 0 || diaSemana === 6;
    const esSabado = diaSemana === 6;
    const manana = new Date(hoy); manana.setDate(hoy.getDate() + 1);
    const diaManana = DIAS[manana.getDay()];
    const mananaEsFDS = manana.getDay() === 0 || manana.getDay() === 6;
    const mananaEsSabado = manana.getDay() === 6;
    const esPrevioFDS = diaSemana === 5;

    const horaActual = hoy.getHours() + hoy.getMinutes() / 60;
    const INICIO = 8, FIN = 18;
    const pctDia = Math.min(1, Math.max(0.05, (horaActual - INICIO) / (FIN - INICIO)));
    const META_DIA = 65;
    const factorManana = mananaEsFDS ? (mananaEsSabado ? 0.60 : 0.28) : 1.0;
    const factorHoy = esFinDeSemana ? (esSabado ? 0.60 : 0.28) : 1.0;

    const jotActual = Number(stats.ingresosJotform || 0);
    const metaAjustadaHoy = Math.round(META_DIA * factorHoy);
    const metaAHora = Math.round(metaAjustadaHoy * pctDia);
    const brechaJOT = jotActual - metaAHora;
    const proyeccionCierre = pctDia > 0 ? Math.round(jotActual / pctDia) : jotActual;
    const proyeccionManana = Math.round(META_DIA * factorManana);
    const estadoDia = brechaJOT >= 0 ? '🟢 EN META' : brechaJOT >= -8 ? '🟡 EN RIESGO' : '🔴 BAJO META';
    const colorEstado = brechaJOT >= 0 ? '#059669' : brechaJOT >= -8 ? '#d97706' : '#dc2626';
    const bgEstado = brechaJOT >= 0 ? '#fff7ed' : brechaJOT >= -8 ? '#fffbeb' : '#fef2f2';
    const borderEstado = brechaJOT >= 0 ? '#f97316' : brechaJOT >= -8 ? '#f59e0b' : '#ef4444';

    const sups = [...(data.supervisores || [])].filter(s => s.nombre_grupo);
    const supsOrd = [...sups].sort((a, b) => Number(b.ingresos_reales) - Number(a.ingresos_reales));
    const top3 = supsOrd.slice(0, 3);
    const bot3 = [...supsOrd].reverse().slice(0, 3).filter(s => Number(s.ingresos_reales || 0) < Number(supsOrd[0]?.ingresos_reales || 99));

    const semaforo = (val, good, warn) => val >= good ? '#059669' : val >= warn ? '#d97706' : '#dc2626';
    const f1 = v => isNaN(Number(v)) ? '—' : Number(v).toFixed(1);

    const estrategiaTop = (s) => {
      const ef = Number(s.eficiencia || 0);
      const jot = Number(s.ingresos_reales || 0);
      const inst = Number(s.tasa_instalacion || 0);
      const desc = Number(s.pct_descarte || 0);
      if (ef >= 40) return `Efectividad ${ef.toFixed(1)}% sobresaliente — compartir cadencia de llamadas y proceso de calificación.`;
      if (inst >= 88) return `Tasa instalación ${inst.toFixed(1)}% — coordinación técnica ejemplar. Replicar protocolo post-cierre.`;
      if (desc <= 25) return `Descarte ${desc.toFixed(1)}% — gestión de leads de alta calidad. Revisar criterios de filtrado.`;
      return `Producción ${jot} JOT destacada — replicar metodología de seguimiento y timing de contacto.`;
    };

    const acciones = [];
    if (brechaJOT < -5) acciones.push('📞 Activar recuperación de leads sin gestión — redistribuir entre asesores disponibles.');
    if (Number(stats.efectividad) < 38) acciones.push('🎯 Efectividad por debajo del umbral — sesión de roleplay y revisión de objeciones.');
    if (Number(stats.descartePorc) > 35) acciones.push('🔍 Descarte elevado — ajustar segmentación de campaña y criterios de calificación VELSA.');
    if (Number(stats.tasaInstalacion) < 80) acciones.push('🔧 Tasa instalación baja — coordinación urgente área técnica, priorizar agenda del día.');
    if (Number(stats.regularizar) > 5) acciones.push(`📝 ${stats.regularizar} casos por regularizar — resolver antes del mediodía, involucrar coordinador.`);
    if (top3[0]) acciones.push(`🏆 Compartir metodología de ${top3[0]?.nombre_grupo} — sesión de best-practice con el equipo completo.`);
    if (mananaEsFDS) {
      acciones.push(`📅 ${diaManana} es ${mananaEsSabado ? 'sábado' : 'domingo'} — meta ajustada a ${proyeccionManana} JOT. Solo equipo rotativo.`);
      acciones.push('💬 Enviar resumen semanal de VELSA a gerencia antes del cierre de hoy.');
    } else if (esPrevioFDS) {
      acciones.push('📊 Consolidar métricas semanales — enviar reporte a coordinación antes de las 17h.');
    } else {
      acciones.push('📋 Briefing 07:45 con supervisores VELSA — asignar focos del día y metas por asesor.');
    }
    if (acciones.length < 4) acciones.push('✅ Equipo en condiciones óptimas — mantener ritmo y reforzar seguimiento de leads tibios.');

    const fechaStr = `${hoy.getDate()} de ${MESES[hoy.getMonth()]} de ${hoy.getFullYear()}`;
    const horaStr = hoy.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/>
<title>Informe 360° VELSA — ${fechaStr}</title>
<style>
@page{size:A4;margin:0mm 13mm 10mm;}
*{margin:0;padding:0;box-sizing:border-box;}
body{font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:8.5pt;color:#0f172a;background:#fff;}
.p2{page-break-before:always;}
/* ── Barra de color corporativo ── */
.topbar{height:6px;background:linear-gradient(90deg,#1A3A6E 0%,#378ADD 65%,#70bdf5 100%);margin-bottom:0;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
/* ── Header ── */
.hdr{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1A3A6E;padding:9px 0 9px;margin-bottom:11px;}
.hdr-logo{display:flex;align-items:center;gap:9px;}
.hdr-badge{background:#1A3A6E;color:#fff;font-size:10pt;font-weight:900;padding:5px 11px;border-radius:5px;letter-spacing:1px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.hdr-tag{background:#f97316;color:#fff;font-size:7pt;font-weight:900;padding:2px 7px;border-radius:3px;letter-spacing:.5px;vertical-align:middle;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.hdr h1{font-size:13pt;font-weight:900;color:#1A3A6E;letter-spacing:-0.3px;margin:0;}
.hdr p{font-size:7pt;color:#64748b;margin-top:2px;}
.hdr-r{text-align:right;font-size:7pt;color:#64748b;line-height:1.7;}
.hdr-r .dia{font-size:9.5pt;font-weight:900;color:#1A3A6E;}
/* ── Secciones ── */
.sec{font-size:7.5pt;font-weight:900;text-transform:uppercase;letter-spacing:.9px;color:#1A3A6E;border-left:3px solid #378ADD;padding:4px 8px;margin:11px 0 5px;background:#eef4fc;border-radius:0 4px 4px 0;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.sec.red{color:#b91c1c;border-color:#ef4444;background:#fff5f5;}
/* ── Banner estado ── */
.banner{border-radius:8px;padding:8px 13px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:10px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.banner .estado{font-size:12pt;font-weight:900;}
.banner .det{font-size:7pt;color:#334155;text-align:right;line-height:1.7;}
/* ── KPI Cards ── */
.kgrid{display:grid;grid-template-columns:repeat(6,1fr);gap:5px;margin-bottom:11px;}
.kcard{border-radius:7px;padding:8px 6px;border-width:1px;border-style:solid;text-align:center;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.kcard .lbl{font-size:5.5pt;color:#64748b;font-weight:700;text-transform:uppercase;margin-bottom:3px;letter-spacing:.3px;}
.kcard .val{font-size:17pt;font-weight:900;line-height:1.1;}
.kcard .meta{font-size:5.5pt;color:#94a3b8;margin-top:2px;}
/* ── Tablas ── */
table{width:100%;border-collapse:collapse;margin-bottom:10px;}
th{background:#1A3A6E;color:#fff;font-size:6.5pt;font-weight:700;padding:6px 4px;text-align:center;text-transform:uppercase;letter-spacing:.3px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
td{font-size:7pt;padding:4.5px 3px;border-bottom:1px solid #dbe8f8;text-align:center;}
tr:nth-child(even) td{background:#f0f6ff;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.tdn{text-align:left;font-weight:700;color:#1A3A6E;padding-left:7px;}
/* ── Cards supervisor / proyección ── */
.pcard{border-radius:8px;padding:9px 11px;margin-bottom:6px;border-width:1px;border-style:solid;}
.pcard .pname{font-size:9pt;font-weight:900;color:#0f172a;}
.pcard .pmeta{display:flex;gap:10px;margin-top:3px;font-size:7pt;color:#475569;flex-wrap:wrap;}
.pcard .ptip{margin-top:5px;font-size:7pt;color:#334155;background:#f0f6ff;border-radius:4px;padding:5px 8px;border-left:2px solid #378ADD;}
.pgrid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:11px;}
.pcrd{border-radius:9px;padding:11px 13px;border-width:1px;border-style:solid;}
.pcrd .pl{font-size:6pt;font-weight:900;text-transform:uppercase;margin-bottom:4px;letter-spacing:.4px;}
.pcrd .pv{font-size:22pt;font-weight:900;line-height:1.05;}
.pcrd .pd{font-size:6.5pt;margin-top:4px;color:#475569;line-height:1.5;}
/* ── Acciones ── */
.aitem{display:flex;gap:7px;padding:5px 0;border-bottom:1px solid #dbe8f8;font-size:8pt;align-items:flex-start;}
/* ── Footer ── */
.ftr{margin-top:12px;padding-top:6px;border-top:2px solid #1A3A6E;font-size:6.5pt;color:#64748b;display:flex;justify-content:space-between;align-items:center;}
.ftr-logo{font-weight:900;color:#1A3A6E;letter-spacing:.5px;font-size:7pt;}
</style></head><body>
<div class="topbar"></div>
<div class="hdr">
  <div class="hdr-logo">
    <span class="hdr-badge">NOVO ERP</span>
    <div>
      <h1>SISTEMA DE INDICADORES &nbsp;<span class="hdr-tag">VELSA</span></h1>
      <p>Informe de Gestión Comercial 360° — Velsa</p>
    </div>
  </div>
  <div class="hdr-r"><div class="dia">${diaActual.toUpperCase()}, ${fechaStr}</div><div>Generado: ${horaStr} &nbsp;·&nbsp; Período: ${filtros.fechaDesde} → ${filtros.fechaHasta}</div></div>
</div>
<div class="banner" style="background:${bgEstado};border:1.5px solid ${borderEstado};">
  <span class="estado" style="color:${colorEstado}">${estadoDia}</span>
  <span class="det">JOT logrados: <b>${jotActual}</b> &nbsp;·&nbsp; Meta a esta hora: <b>${metaAHora}</b> &nbsp;·&nbsp; Brecha: <b>${brechaJOT>=0?'+':''}${brechaJOT}</b><br/>
  ${esFinDeSemana?`⚠️ ${diaActual} — meta ajustada al ${Math.round(factorHoy*100)}% &nbsp;·&nbsp; `:''}Ritmo proyecta <b>${proyeccionCierre} JOT</b> al cierre</span>
</div>
<div class="sec">📊 Indicadores Clave del Día</div>
<div class="kgrid">
${[
  {l:'Leads Totales',v:stats.leadsGestionables,c:'#ea580c',bg:'#fff7ed'},
  {l:'Ingresos JOT',v:jotActual,c:brechaJOT>=0?'#059669':'#dc2626',bg:brechaJOT>=0?'#f0fdf4':'#fef2f2'},
  {l:'Efectividad',v:`${f1(stats.efectividad)}%`,c:semaforo(Number(stats.efectividad),40,25),bg:'#fafaf9'},
  {l:'Tasa Inst.',v:`${f1(stats.tasaInstalacion)}%`,c:semaforo(Number(stats.tasaInstalacion),80,65),bg:'#fafaf9'},
  {l:'Descarte %',v:`${f1(stats.descartePorc)}%`,c:Number(stats.descartePorc)<=30?'#059669':'#dc2626',bg:'#fafaf9'},
  {l:'Regularizar',v:stats.regularizar||0,c:Number(stats.regularizar)>0?'#d97706':'#059669',bg:Number(stats.regularizar)>0?'#fffbeb':'#f0fdf4'},
].map(k=>`<div class="kcard" style="background:${k.bg};border-color:${k.c}40"><div class="lbl">${k.l}</div><div class="val" style="color:${k.c}">${k.v}</div></div>`).join('')}
</div>
<div class="sec">📋 Evaluación 360° por Supervisor</div>
<table><thead><tr><th style="text-align:left;padding-left:6px">Supervisor</th><th>JOT</th><th>Leads</th><th>Efectiv.</th><th>Tasa Inst.</th><th>Activos</th><th>Descarte</th><th>Est.</th></tr></thead>
<tbody>${sups.slice(0,13).map(s=>{
  const jot=Number(s.ingresos_reales||0);
  const leads=Number(s.leads_gestionables||0);
  const ef=leads>0?((jot/leads)*100).toFixed(1):'0.0';
  const inst=Number(s.tasa_instalacion||0);
  const act=Number(s.ventas_activas||0);
  const desc=Number(s.pct_descarte||0);
  const est=jot>=12?'🟢':jot>=6?'🟡':'🔴';
  return`<tr><td class="tdn">${s.nombre_grupo||'—'}</td><td style="color:${semaforo(jot,12,6)};font-weight:900">${jot}</td><td>${leads}</td><td style="color:${semaforo(Number(ef),40,25)};font-weight:700">${ef}%</td><td style="color:${semaforo(inst,80,65)};font-weight:700">${inst.toFixed(1)}%</td><td>${act}</td><td style="color:${Number(desc)<=30?'#059669':'#dc2626'}">${desc.toFixed(1)}%</td><td>${est}</td></tr>`;
}).join('')}</tbody></table>
<div class="ftr"><span class="ftr-logo">▌ NOVO ERP · VELSA</span><span>Informe de Gestión Comercial 360° · Confidencial · Uso Gerencial</span><span>Página 1 / 2</span></div>
<div class="p2">
<div class="topbar"></div>
<div class="hdr">
  <div class="hdr-logo">
    <span class="hdr-badge">NOVO ERP</span>
    <div>
      <h1>ESTRATEGIA &amp; ACCIÓN &nbsp;<span class="hdr-tag">VELSA</span></h1>
      <p>Velsa · Indicadores Comerciales · ${diaActual} ${fechaStr}</p>
    </div>
  </div>
  <div class="hdr-r"><div class="dia">Para: Gerencia y Coordinadores</div><div>Confidencial · Uso interno</div></div>
</div>
<div class="sec">🏆 TOP 3 — Replicar Estrategia</div>
${top3.map((s,i)=>{
  const jot=Number(s.ingresos_reales||0);
  const leads=Number(s.leads_gestionables||0);
  const ef=leads>0?((jot/leads)*100).toFixed(1):'0.0';
  const act=Number(s.ventas_activas||0);
  const clr=['#c2410c','#b45309','#7c3aed'][i];
  const bg=['#fff7ed','#fefce8','#faf5ff'][i];
  const bc=['#fb923c','#fbbf24','#a78bfa'][i];
  return`<div class="pcard" style="background:${bg};border-color:${bc}"><div style="display:flex;align-items:center;gap:8px"><span style="font-size:14pt;font-weight:900;color:${clr};min-width:26px">#${i+1}</span><div><div class="pname">${s.nombre_grupo||'—'}</div><div class="pmeta"><span>JOT: <b>${jot}</b></span><span>Leads: <b>${leads}</b></span><span>Efectividad: <b>${ef}%</b></span><span>Activos: <b>${act}</b></span></div></div></div><div class="ptip" style="border-color:${bc}">💡 ${estrategiaTop(s)}</div></div>`;
}).join('')}
<div class="sec red">🚨 FOCOS DE INTERVENCIÓN</div>
${bot3.slice(0,3).map(s=>{
  const jot=Number(s.ingresos_reales||0);
  const leads=Number(s.leads_gestionables||0);
  const ef=leads>0?((jot/leads)*100).toFixed(1):'0.0';
  const desc=Number(s.pct_descarte||0);
  const causas=[];
  if(Number(ef)<20)causas.push(`efectividad ${ef}% — revisar proceso de calificación y script`);
  if(desc>40)causas.push(`descarte ${desc.toFixed(1)}% — revisar calidad de leads VELSA`);
  if(jot<4)causas.push(`producción mínima (${jot} JOT) — acompañamiento directo urgente`);
  if(!causas.length)causas.push(`métricas bajo el promedio del equipo — agendar reunión 1:1 hoy`);
  return`<div class="pcard" style="background:#fef2f2;border-color:#fca5a5"><div style="display:flex;align-items:center;gap:8px"><span style="font-size:12pt;font-weight:900;color:#dc2626;min-width:26px">⚠️</span><div><div class="pname">${s.nombre_grupo||'—'}</div><div class="pmeta"><span>JOT: <b style="color:#dc2626">${jot}</b></span><span>Leads: <b>${leads}</b></span><span>Efectividad: <b style="color:#dc2626">${ef}%</b></span><span>Descarte: <b style="color:#dc2626">${desc.toFixed(1)}%</b></span></div></div></div><div class="ptip" style="border-color:#ef4444;background:#fff5f5">🔧 ${causas.join(' · ')}</div></div>`;
}).join('')}
<div class="sec">🔮 Proyección para Mañana — ${diaManana.toUpperCase()}</div>
<div class="pgrid">
  <div class="pcrd" style="background:#fff7ed;border-color:#fb923c"><div class="pl" style="color:#c2410c">📈 Cierre Estimado Hoy</div><div class="pv" style="color:#c2410c">${proyeccionCierre} JOT</div><div class="pd">Ritmo: ${jotActual} JOT en el ${(pctDia*100).toFixed(0)}% del día · Meta: ${metaAjustadaHoy}${esFinDeSemana?' (ajustada)':''}<br/>${brechaJOT>=0?'✅ Tendencia positiva — mantener cadencia':'⚠️ Acelerar cierres en las próximas horas'}</div></div>
  <div class="pcrd" style="background:${mananaEsFDS?'#fffbeb':'#f0fdf4'};border-color:${mananaEsFDS?'#fbbf24':'#10b981'}"><div class="pl" style="color:${mananaEsFDS?'#92400e':'#065f46'}">🎯 Meta ${diaManana}</div><div class="pv" style="color:${mananaEsFDS?'#d97706':'#059669'}">${proyeccionManana} JOT</div><div class="pd">${mananaEsFDS?`⚠️ Fin de semana — factor ${Math.round(factorManana*100)}% aplicado<br/>Enfoque en leads de alta intención, no cantidad`:`📅 Jornada completa — meta estándar ${META_DIA} JOT<br/>Briefing supervisores VELSA a las 07:45`}</div></div>
</div>
<div class="sec">⚡ Plan de Acción — ${diaManana.toUpperCase()}</div>
${acciones.map((a,i)=>`<div class="aitem"><span style="color:#ea580c;font-weight:900;min-width:20px">${i+1}.</span><span>${a}</span></div>`).join('')}
<div class="ftr"><span class="ftr-logo">▌ NOVO ERP · VELSA</span><span>Informe Gerencial 360° · Confidencial · Generado: ${horaStr}</span><span>Página 2 / 2 · ${fechaStr}</span></div>
</div>
<script>window.onload=()=>setTimeout(()=>window.print(),350);</script>
</body></html>`;

    const w = window.open('', '_blank', 'width=900,height=700');
    if (w) { w.document.write(html); w.document.close(); }
  };

  useEffect(() => {
    if (tabActiva !== "GENERAL") cancelarPrefetch(); // ya entró a otra pestaña: no precargar
    if (tabActiva === "GENERAL") {
      fetchDashboard();
    }
    else if (tabActiva === "MONITOREO") fetchMonitoreo();
    else if (tabActiva === "REPORTE180") fetchReporte180();
  }, [tabActiva]);

  // ──────────────────────────────────────────────────────────────────────────
  // FORZAR REFRESH: refresca la vista materializada en el servidor (datos
  // frescos del CRM) y luego re-consulta la pestaña activa. Resuelve el caso
  // "se queda cargando" que Ctrl+Shift+R no arregla (los datos viven en la MV,
  // no en el navegador).
  // ──────────────────────────────────────────────────────────────────────────
  const forzarRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setApiError(null);
    try {
      const res = await fetch(
        `${import.meta.env.VITE_API_URL}/api/indicadores-velsa/force-refresh`,
        { method: 'POST', headers: { 'Cache-Control': 'no-cache' } }
      );
      // 429/409 = refrescada hace poco o en progreso: no es error fatal, igual re-consultamos.
      if (!res.ok && res.status !== 429 && res.status !== 409) {
        const j = await res.json().catch(() => ({}));
        setApiError(j.message || j.error || `No se pudo refrescar (HTTP ${res.status})`);
      }
    } catch (e) {
      console.error('Error force-refresh Velsa:', e);
    } finally {
      // Re-consultar la pestaña activa con los datos ya refrescados
      if (tabActiva === "GENERAL") { fetchDashboard(filtros); setCrmVersion(v => v + 1); }
      else if (tabActiva === "MONITOREO") fetchMonitoreo();
      else if (tabActiva === "REPORTE180") fetchReporte180(filtros180);
      setRefreshing(false);
    }
  };

  const descargarExcel = (tipo, filasPrecargadas) => {
    const list = filasPrecargadas || (tipo === "CRM" ? dataCRMDetalle : data.dataNetlife);
    if (!list || !list.length) return;
    const nombresJotform = { ETAPA: "ETAPA BITRIX", FECHA_CREACION: "FECHA DE CREACIÓN BITRIX", ASESOR: "ASESOR RESPONSABLE BITRIX", FECHA_CREACION_JOT: "FECHA DE CREACIÓN JOTFORM", FECHA_ASIGNACION: "FECHA DE ASIGNACIÓN", COD_ASESOR_JOT: "CÓDIGO ASESOR JOTFORM", ASESOR_USUARIO: "ASESOR USUARIO", SERVICIO_ADICIONAL_FACTURADO: "SERVICIO ADICIONAL (FACTURADO)", OBSERVACION: "OBSERVACIÓN DE LA VENTA" };
    const filasExcel = tipo === "JOTFORM"
      ? list.map(normalizarFilaDetalleJotform).map((fila) => Object.fromEntries(Object.entries(fila).map(([clave, valor]) => [nombresJotform[clave] || clave, valor])))
      : list;
    const ws = XLSX.utils.json_to_sheet(filasExcel);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, tipo);
    XLSX.writeFile(wb, `Reporte_${tipo}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // Mismo cálculo ponderado que Novonet: suma absolutos por asesor y
  // divide una sola vez. Evita promediar porcentajes de supervisores.
  const stats = useMemo(() => calcularStatsIndicadores(data), [data]);


  const CustomBarLabel = ({ x, y, width, value }) => !value ? null : <text x={x + width / 2} y={y + 18} fill="#ffffff" textAnchor="middle" fontSize={11} fontWeight="900" dominantBaseline="middle">{value}</text>;
  const CustomActivosLabel = ({ x, y, width, value }) => !value ? null : <text x={x + width / 2} y={y - 8} fill="#fb923c" textAnchor="middle" fontSize={10} fontWeight="900">{value}</text>;
  const CustomFaltanteLabel = ({ x, y, width, value }) => !value ? null : <text x={x + width / 2} y={y - 8} fill="#f87171" textAnchor="middle" fontSize={10} fontWeight="900">-{value}</text>;
  const CustomXAxisTickVertical = ({ x, y, payload }) => {
    const nombre = (payload.value || '').length > 14 ? payload.value.substring(0, 14) + '…' : payload.value;
    return <g transform={`translate(${x},${y})`}><text x={0} y={0} dy={4} textAnchor="end" fill="#78716c" fontSize={8} fontWeight={700} transform="rotate(-55)">{nombre}</text></g>;
  };

  const totalBaseEmbudo = (data.graficoEmbudo || []).reduce((acc, item) => acc + Number(item.total || 0), 0) || 1;

  // ── Embudo por día (barra apilada) ──────────────────────────────────────
  // Orden/color de las etapas = mismo orden que ya usa la leyenda de la
  // derecha (data.graficoEmbudo, de mayor a menor total), para que el color
  // de cada etapa sea idéntico en la leyenda y en los segmentos de la barra.
  const etapasEmbudoOrdenadas = useMemo(
    () => (data.graficoEmbudo || []).map(e => e.etapa),
    [data.graficoEmbudo]
  );

  // Pivotea [{fecha, etapa, total}, ...] → una fila por día con una columna
  // por etapa (para apilar) + _total (suma del día, para la etiqueta y el
  // tooltip). Mismos filtros que el total general (misma query en backend),
  // así que la suma de todas las barras siempre cuadra con TOTAL: {totalBaseEmbudo}.
  const dataEmbudoPorDia = useMemo(() => {
    const porFecha = new Map();
    (data.graficoEmbudoPorDia || []).forEach(r => {
      const fechaStr = r.fecha instanceof Date ? r.fecha.toISOString() : String(r.fecha || '');
      const key = fechaStr.split('T')[0];
      if (!key) return;
      if (!porFecha.has(key)) {
        porFecha.set(key, { fecha: key, fechaDia: formatFechaCorta(fechaStr), _total: 0 });
      }
      const fila  = porFecha.get(key);
      const etapa = r.etapa || 'SIN ETAPA';
      fila[etapa] = (fila[etapa] || 0) + Number(r.total || 0);
      fila._total += Number(r.total || 0);
    });
    return Array.from(porFecha.values()).sort((a, b) => a.fecha.localeCompare(b.fecha));
  }, [data.graficoEmbudoPorDia]);

  // Tooltip del embudo por día: desglosa cada etapa presente ese día + el
  // total (mismo total que muestra la etiqueta encima de la barra).
  const TooltipEmbudoDia = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    // La serie `_total` solo dibuja la etiqueta superior. Recharts también la
    // entrega al tooltip personalizado; excluirla evita duplicar el total y
    // dividir por dos los porcentajes reales de las etapas.
    const visibles = payload.filter((p) => {
      const nombre = String(p.name || '').trim().toUpperCase();
      const dataKey = typeof p.dataKey === 'string' ? p.dataKey.trim().toUpperCase() : '';
      const esTotalAuxiliar = nombre === '_TOTAL' || dataKey === '_TOTAL';
      return !esTotalAuxiliar && Number(p.value) > 0;
    });
    const total = visibles.reduce((s, p) => s + Number(p.value || 0), 0);
    return (
      <div style={{ backgroundColor: '#0c0a09', border: '1px solid #292524', borderRadius: 8, padding: '10px 12px', fontSize: 10, minWidth: 320, maxWidth: 'min(420px, calc(100vw - 32px))' }}>
        <p style={{ color: '#fff', fontWeight: 900, marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em', borderBottom: '1px solid #292524', paddingBottom: 4 }}>DÍA {label}</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 40px 48px', gap: 12, marginBottom: 4, color: '#78716c', fontSize: 9, fontWeight: 700, textTransform: 'uppercase' }}>
          <span>Etapa</span><span style={{ textAlign: 'right' }}>Cant.</span><span style={{ textAlign: 'right' }}>% día</span>
        </div>
        {visibles.map((p, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 40px 48px', gap: 12, alignItems: 'start', marginBottom: 3 }}>
            <span style={{ color: '#a8a29e', textTransform: 'uppercase', overflowWrap: 'anywhere' }}>{p.name}</span>
            <span style={{ fontWeight: 900, color: p.fill || p.color, textAlign: 'right' }}>{p.value}</span>
            <span style={{ fontWeight: 900, color: '#fff', textAlign: 'right' }}>{((Number(p.value) / total) * 100).toFixed(1)}%</span>
          </div>
        ))}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 40px 48px', gap: 12, paddingTop: 4, marginTop: 4, borderTop: '1px solid #292524' }}>
          <span style={{ color: '#a8a29e' }}>TOTAL</span>
          <span style={{ fontWeight: 900, color: '#fff', textAlign: 'right' }}>{total}</span>
          <span style={{ fontWeight: 900, color: '#fff', textAlign: 'right' }}>100%</span>
        </div>
      </div>
    );
  };

  // Planes por categoría (Hogar / Pymes / Adulto Mayor) — pestaña REPORTE D-1
  const PLANES_CAT_DASH = data.planesPorCategoria || {};
  const FILAS_PLANES_DASH = [
    { key: 'hogar',        label: 'HOGAR',         velocidad: '400 - 2000 Mbps' },
    { key: 'pymes',        label: 'PYMES',         velocidad: '600 - 2000 Mbps' },
    { key: 'profesional',  label: 'PROFESIONAL / PRO', velocidad: 'SEGÚN PLAN' },
    { key: 'adulto_mayor', label: 'ADULTO MAYOR',  velocidad: '400 - 2000 Mbps' },
    { key: 'gamer',        label: 'GAMER',          velocidad: 'SEGÚN PLAN' },
    { key: 'servicios_adicionales', label: 'SERVICIOS ADICIONALES', velocidad: 'NO APLICA' },
  ];
  const TOT_PLANES_DASH = FILAS_PLANES_DASH.filter(f => f.key !== 'servicios_adicionales').reduce((a, f) => ({
    ing: a.ing + Number(PLANES_CAT_DASH[f.key]?.ingresados || 0),
    act: a.act + Number(PLANES_CAT_DASH[f.key]?.activos || 0),
  }), { ing: 0, act: 0 });
  const TablaPlanesPorCategoriaDash = () => (
    <table className="w-full text-left border-collapse">
      <thead>
        <tr className="border-b border-slate-200">
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest">PLAN</th>
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest">VELOCIDAD REF.</th>
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest text-right">INGRESADOS</th>
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest text-right">ACTIVOS</th>
        </tr>
      </thead>
      <tbody>
        {FILAS_PLANES_DASH.map((fila) => {
          const d = PLANES_CAT_DASH[fila.key] || { ingresados: 0, activos: 0 };
          return (
            <tr key={fila.key} className="border-b border-slate-100 last:border-0">
              <td className="py-2.5 px-2 text-[10px] font-black text-slate-700 uppercase">{fila.label}</td>
              <td className="py-2.5 px-2 text-[9px] font-bold text-slate-400">{fila.velocidad}</td>
              <td className="py-2.5 px-2 text-[11px] font-black text-orange-600 text-right">{d.ingresados} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.ingresados, TOT_PLANES_DASH.ing)})</span></td>
              <td className="py-2.5 px-2 text-[11px] font-black text-amber-600 text-right">{d.activos} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.activos, TOT_PLANES_DASH.act)})</span></td>
            </tr>
          );
        })}
  <tr className="border-t-2 border-slate-300 bg-slate-50">
          <td className="py-2.5 px-2 text-[10px] font-black text-slate-800 uppercase">TOTAL PLANES</td>
          <td className="py-2.5 px-2 text-[9px] font-bold text-slate-400">SIN SERV. ADICIONALES</td>
          <td className="py-2.5 px-2 text-[11px] font-black text-slate-800 text-right">{TOT_PLANES_DASH.ing} <span className="text-[9px] font-bold text-slate-400">(100%)</span></td>
          <td className="py-2.5 px-2 text-[11px] font-black text-slate-800 text-right">{TOT_PLANES_DASH.act} <span className="text-[9px] font-bold text-slate-400">(100%)</span></td>
        </tr>
      </tbody>
    </table>
  );
  const CustomFunnelLabel = ({ x, y, width, height, index }) => {
    if (height < 22) return null;
    const item = (data.graficoEmbudo || [])[index];
    if (!item) return null;
    const pct = ((Number(item.total) / totalBaseEmbudo) * 100).toFixed(1);
    return <text x={x + width / 2} y={y + height / 2} fill="#ffffff" textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight="900">{`${item.etapa} = ${item.total} (${pct}%)`}</text>;
  };

  // ── Monitoreo: GESTIONABLES DE HOY vs INGRESOS JOT DE HOY (2026-12-18) ──
  // Antes la barra "gestionables" era la del MES (desde el día 1) y se comparaba
  // con ingresos de HOY: barras de 60 junto a barras de 1 y efectividades
  // de 0,1 % sin sentido. Ahora todo es del día: real_dia_leads ya lo calcula
  // el backend (gestionables creados hoy). Efectividad = JOT hoy / gestionables hoy.
  const filaMonitoreo = (x) => {
    const g   = Number(x.real_dia_leads   || 0);
    const j   = Number(x.v_subida_jot_hoy || 0);
    return {
      nombre: x.nombre_grupo || 'SIN ASIGNAR',
      gestionables: g,
      jot: j,
      crm: Number(x.v_subida_crm_hoy || 0),
      activos: Number(x.activos_jot_hoy || 0),
      efect: g > 0 ? Number(((j / g) * 100).toFixed(1)) : null,
    };
  };
  // Ranking: solo quien tuvo actividad hoy, de mayor a menor gestión.
  const rankingMonitoreo = (lista) => {
    const filas = (lista || []).map(filaMonitoreo);
    const activos = filas
      .filter(f => f.gestionables > 0 || f.jot > 0)
      .sort((a, b) => b.gestionables - a.gestionables || b.jot - a.jot || a.nombre.localeCompare(b.nombre));
    return { filas: activos.map(f => ({ ...f, resumen: `${f.jot} de ${f.gestionables}${f.efect != null ? ` · ${f.efect}%` : ''}` })), sinActividad: filas.length - activos.length };
  };
  const rankingAsesores     = rankingMonitoreo(monitoreoData.asesores);
  const rankingSupervisores = rankingMonitoreo(monitoreoData.supervisores);
  const totalBarrasDia = (data.graficoBarrasDia || []).reduce((acc, d) => acc + Number(d.total || 0), 0);

  // ── NUEVO: activaciones por fecha_activacion_date ────────────────────────────
  // Usa activacionesFiltradas cuando el usuario ha aplicado filtros independientes;
  // si no hay filtro activo (null), toma los datos del dashboard.
  const fuenteActivaciones = activacionesFiltradas !== null ? activacionesFiltradas : (data.graficoActivacionesDia || []);
  const totalActivacionesDia = fuenteActivaciones.reduce((acc, d) => acc + Number(d.activaciones || 0), 0);

  const inputCls = "bg-white border border-stone-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none focus:border-orange-500 transition-colors uppercase";
  const selectCls = "bg-white border border-stone-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none appearance-none uppercase";

  const GraficoBarrasDia = () => (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={(data.graficoBarrasDia || []).map(d => ({ ...d, faltante: Math.max(0, 65 - Number(d.total)), activos: Number(d.activos || 0) }))}
        margin={{ top: 30, right: 10, left: 0, bottom: 50 }} barCategoryGap="20%" barGap={2}
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1c1917" />
        <XAxis dataKey="dia" axisLine={false} tickLine={false} tickFormatter={(val) => `${val}`} interval="preserveStartEnd" tick={{ fill: '#57534e', fontSize: 10 }} />
        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#57534e', fontSize: 9 }} domain={[0, dataMax => Math.max(dataMax, 70)]} />
        <Tooltip cursor={{ fill: '#1c1917' }} contentStyle={{ backgroundColor: '#0c0a09', border: '1px solid #44403c', borderRadius: '8px', fontSize: '10px' }}
          formatter={(value, name) => { if (name === 'total') return [value, 'REAL']; if (name === 'activos') return [value, 'ACTIVOS']; if (name === 'faltante') return [value, 'FALTANTE']; return [value, name]; }} />
        <ReferenceLine y={65} stroke="#f97316" strokeDasharray="4 3" strokeWidth={1.5} label={{ value: 'META 65', fill: '#f97316', fontSize: 8, fontWeight: 900, position: 'insideTopRight' }} />
        <Bar dataKey="total" stackId="a" fill="#f97316" radius={[0,0,0,0]} barSize={24}><LabelList dataKey="total" content={CustomBarLabel} /></Bar>
        <Bar dataKey="faltante" stackId="a" fill="rgba(239,68,68,0.35)" radius={[4,4,0,0]} barSize={24}><LabelList dataKey="faltante" content={CustomFaltanteLabel} /></Bar>
        <Bar dataKey="activos" fill="#fb923c" radius={[4,4,0,0]} barSize={14}><LabelList dataKey="activos" content={CustomActivosLabel} /></Bar>
      </BarChart>
    </ResponsiveContainer>
  );

  // ── NUEVO: gráfico activaciones reales por fecha_activacion_date ────────────
  const GraficoActivacionesDia = () => (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={fuenteActivaciones.map(d => ({
          ...d,
          activaciones: Number(d.activaciones || 0),
          dia: d.fecha ? parseInt(String(d.fecha).split('-')[2] || '0', 10) : 0,
        }))}
        margin={{ top: 30, right: 10, left: 0, bottom: 50 }}
        barCategoryGap="20%"
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1c1917" />
        <XAxis dataKey="dia" axisLine={false} tickLine={false} tickFormatter={(val) => `${val}`}
          interval="preserveStartEnd" tick={{ fill: '#7c3aed', fontSize: 10, fontWeight: 700 }} />
        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#57534e', fontSize: 9 }} />
        <Tooltip
          cursor={{ fill: '#1c1917' }}
          contentStyle={{ backgroundColor: '#0c0a09', border: '1px solid #5b21b6', borderRadius: '8px', fontSize: '10px' }}
          formatter={(value) => [value, 'ACTIVACIONES NETLIFE']}
        />
        <Bar dataKey="activaciones" fill="#7c3aed" radius={[4, 4, 0, 0]} barSize={24}>
          <LabelList dataKey="activaciones" position="top" style={{ fill: '#7c3aed', fontSize: 9, fontWeight: 900 }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );


  const GraficoEmbudo = () => (
    <div className="flex gap-4 h-full">
      <div className="flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={dataEmbudoPorDia}
            margin={{ top: 24, right: 10, left: 0, bottom: 34 }}
            barCategoryGap="22%"
          >
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1c1917" />
            <XAxis
              dataKey="fechaDia"
              axisLine={false}
              tickLine={false}
              tick={{ fill: '#78716c', fontSize: 9, fontWeight: 700 }}
            />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#57534e', fontSize: 9 }} />
            <Tooltip content={<TooltipEmbudoDia />} />
            {etapasEmbudoOrdenadas.map((etapa, index) => (
              <Bar key={etapa} dataKey={(row) => row[etapa] || 0} name={etapa} stackId="embudoDia" isAnimationActive={false}
                fill={colorEtapaEmbudo(etapa)}
                radius={index === etapasEmbudoOrdenadas.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}>

              </Bar>
            ))}
            {/* Una sola serie de totales: etiqueta independiente de las etapas vac?as. */}
            <Line dataKey="_total" stroke="none" dot={false} activeDot={false}
              isAnimationActive={false} tooltipType="none" legendType="none">
              <LabelList dataKey="_total" position="top" offset={8}
                style={{ fill: '#475569', fontSize: 10, fontWeight: 900 }} />
            </Line>
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="w-[180px] shrink-0 flex flex-col gap-1.5 py-1 pr-1">
        {(data.graficoEmbudo || []).map((entry, index) => {
          const pct = ((Number(entry.total) / totalBaseEmbudo) * 100).toFixed(1);
          return (
            <div key={index} className="flex items-center gap-2 min-w-0">
              <div className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: colorEtapaEmbudo(entry.etapa) }} />
              <span className="text-[8px] text-stone-400 truncate leading-tight flex-1 uppercase">{entry.etapa}</span>
              <span className="text-[8px] font-black text-slate-800 shrink-0">{entry.total}</span>
              <span className="text-[8px] font-bold text-stone-500 shrink-0">({pct}%)</span>
            </div>
          );
        })}
      </div>
    </div>
  );


  // Barras horizontales: un renglón por persona, nombre legible a la izquierda,
  // resumen "JOT de gestionables · %" a la derecha. Solo dos datos en la gráfica;
  // CRM V.Sub. y Activos quedan en el tooltip y en la tabla de control.
  const COLOR_GEST_HOY = '#fb923c';
  const COLOR_JOT_HOY  = '#059669';
  const colorEfect = (v) => v == null ? '#a8a29e' : v >= 20 ? '#059669' : v >= 10 ? '#d97706' : '#dc2626';

  const TickNombre = ({ x, y, payload }) => {
    const nombre = String(payload?.value || '');
    const corto = nombre.length > 38 ? `${nombre.slice(0, 37)}…` : nombre;
    return (
      <text x={x - 6} y={y} dy={4} textAnchor="end" fill="#292524" fontSize={10} fontWeight={700}>
        <title>{nombre}</title>{corto}
      </text>
    );
  };

  const TickResumen = ({ x, y, payload, filas }) => {
    const fila = filas[payload?.index];
    return (
      <text x={x + 8} y={y} dy={4} textAnchor="start" fontSize={10} fontWeight={900} fill={colorEfect(fila?.efect)}>
        {payload?.value}
      </text>
    );
  };

  const TooltipMonitoreo = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const f = payload[0].payload;
    const fila = (etiqueta, valor, color) => (
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, color: color || '#e7e5e4', fontWeight: 800 }}>
        <span>{etiqueta}</span><span>{valor}</span>
      </div>
    );
    return (
      <div style={{ background: '#1c1917', border: '1px solid #44403c', borderRadius: 8, padding: '8px 12px', fontSize: 10, minWidth: 190 }}>
        <div style={{ color: '#fafaf9', fontWeight: 900, marginBottom: 6 }}>{f.nombre}</div>
        {fila('Gestionables hoy', f.gestionables, COLOR_GEST_HOY)}
        {fila('Ingresos JOT hoy', f.jot, '#34d399')}
        {fila('Efectividad', f.efect != null ? `${f.efect}%` : '—', colorEfect(f.efect))}
        <div style={{ borderTop: '1px solid #44403c', margin: '6px 0' }} />
        {fila('CRM venta subida hoy', f.crm, '#a8a29e')}
        {fila('Activos hoy', f.activos, '#a8a29e')}
      </div>
    );
  };

  const GraficoRankingMonitoreo = ({ ranking, barra = 10 }) => {
    if (!ranking.filas.length) {
      return (
        <div className="h-full flex items-center justify-center text-[10px] font-black text-stone-400 uppercase tracking-widest">
          Sin gestión registrada hoy
        </div>
      );
    }
    return (
      <ResponsiveContainer width="100%" height="100%">
        <BarChart layout="vertical" data={ranking.filas} margin={{ top: 4, right: 8, left: 8, bottom: 4 }} barCategoryGap="24%" barGap={2}>
          <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="#e7e5e4" />
          <XAxis type="number" allowDecimals={false} axisLine={false} tickLine={false} tick={{ fill: '#78716c', fontSize: 10 }} />
          <YAxis type="category" dataKey="nombre" width={250} axisLine={false} tickLine={false} tick={<TickNombre />} interval={0} />
          <YAxis yAxisId="resumen" orientation="right" type="category" dataKey="resumen" width={110} axisLine={false} tickLine={false}
            tick={<TickResumen filas={ranking.filas} />} interval={0} />
          <Tooltip content={<TooltipMonitoreo />} cursor={{ fill: '#f5f5f4' }} />
          <Bar dataKey="gestionables" name="Gestionables hoy" fill={COLOR_GEST_HOY} radius={[0, 4, 4, 0]} barSize={barra}>
            <LabelList dataKey="gestionables" position="right" style={{ fontSize: 9, fill: '#c2410c', fontWeight: 900 }} formatter={v => (v > 0 ? v : '')} />
          </Bar>
          <Bar dataKey="jot" name="Ingresos JOT hoy" fill={COLOR_JOT_HOY} radius={[0, 4, 4, 0]} barSize={barra}>
            <LabelList dataKey="jot" position="right" style={{ fontSize: 9, fill: '#047857', fontWeight: 900 }} formatter={v => (v > 0 ? v : '')} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    );
  };

  // Altura según la cantidad de filas: nadie queda apretado.
  const altoRanking = (n, porFila, minimo) => Math.max(minimo, n * porFila + 40);

  return (
    <div className="min-h-screen bg-stone-100 p-6 font-['Inter',_sans-serif] text-stone-900">

      <EstilosCarga />
      <BarraCarga activa={cargandoVisible} color="#ea580c" />

      {/* Alertas flotantes */}
      <div className="fixed top-5 right-5 z-50 flex flex-col gap-2">
        {alertas.map(alerta => (
          <div key={alerta.id} className={`${alerta.color} text-white px-6 py-4 rounded-2xl shadow-2xl text-[11px] font-black tracking-wider border max-w-sm uppercase`}>{alerta.mensaje}</div>
        ))}
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-800 tracking-tight flex items-center gap-2 uppercase">
            <span className="text-white px-2.5 py-1 rounded-lg italic text-lg font-black shadow-lg" style={{background:'linear-gradient(135deg,#dc2626,#991b1b)'}}>🔴 VLS</span>
            SISTEMA DE INDICADORES
          </h1>
          <p className="text-[9px] text-stone-400 font-bold uppercase tracking-widest mt-0.5 ml-0.5">Velsa · Netlife · Análisis en tiempo real</p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          {/* Botón FORZAR REFRESH — refresca la MV y re-consulta */}
          <button
            onClick={forzarRefresh}
            disabled={refreshing}
            title="Refresca los datos desde el CRM y vuelve a consultar (usar si la información se queda cargando o desactualizada)"
            className={`flex-none px-4 py-2 text-[9px] font-black rounded-xl uppercase tracking-wide whitespace-nowrap flex items-center gap-1.5 transition-all duration-200 border ${refreshing ? 'bg-stone-200 text-stone-400 border-stone-200 cursor-not-allowed' : 'text-white border-transparent shadow-lg hover:scale-[1.02]'}`}
            style={refreshing ? {} : { background: 'linear-gradient(135deg,#dc2626,#991b1b)' }}
          >
            <span className={`text-[11px] ${refreshing ? 'animate-spin inline-block' : ''}`}>🔄</span>
            {refreshing ? 'ACTUALIZANDO…' : 'FORZAR REFRESH'}
          </button>
          <div className="flex gap-1 bg-stone-100/80 backdrop-blur-sm p-1 rounded-2xl border border-stone-200 shadow-inner overflow-x-auto">
            {[
              { id:'GENERAL',    icon:'📊', label:'REPORTE D-1',  grad:'linear-gradient(135deg,#1c1917,#292524)' },
              { id:'MONITOREO',  icon:'⏱️', label:'MONITOREO',    grad:'linear-gradient(135deg,#ea580c,#c2410c)' },
              { id:'REPORTE180', icon:'🔭', label:'REPORTE 180°', grad:'linear-gradient(135deg,#d97706,#b45309)' },
              { id:'CONSULTA',   icon:'📥', label:'CONSULTA',     grad:'linear-gradient(135deg,#1A3A6E,#1e3a8a)' },
              { id:'EFECTIVIDAD',icon:'🎯', label:'EFECTIVIDAD DIARIA', grad:'linear-gradient(135deg,#047857,#065f46)' },
            ].map(tab => (
              <button key={tab.id} onClick={() => setTabActiva(tab.id)}
                style={tabActiva === tab.id ? { background: tab.grad } : {}}
                className={`flex-none px-4 py-2 text-[9px] font-black rounded-xl transition-all duration-200 uppercase tracking-wide whitespace-nowrap flex items-center gap-1.5 ${tabActiva === tab.id ? 'text-white shadow-lg scale-[1.02]' : 'text-stone-500 hover:bg-white hover:text-stone-700 hover:shadow-sm'}`}>
                <span className="text-[11px]">{tab.icon}</span>{tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tabActiva === "GENERAL" ? (
        <div className="animate-in fade-in duration-500">

          {/* Panel de filtros */}
          <div className="relative z-30 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm mb-8 overflow-visible border border-slate-200/80" style={{boxShadow:'0 1px 3px rgba(0,0,0,.06),0 4px 16px rgba(234,88,12,.04)'}}>
            <div className="p-6 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-9 gap-4 items-end">
              {/* Período — solo actualiza al cambiar fecha (no hace fetch por tecla) */}
              <div className="lg:col-span-2 flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">PERÍODO DE CONSULTA</label>
                <div className="flex bg-white border border-slate-300 rounded-2xl p-1.5 shadow-inner">
                  <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                    value={filtros.fechaDesde}
                    onChange={e => updateFiltroFecha('fechaDesde', e.target.value)} />
                  <div className="text-slate-400 px-2 font-black self-center">-</div>
                  <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                    value={filtros.fechaHasta}
                    onChange={e => updateFiltroFecha('fechaHasta', e.target.value)} />
                </div>
              </div>

              {/* FECHA ACTIVACIÓN — filtro opcional e independiente, no afecta nada si queda vacío */}
              <div className="lg:col-span-2 flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase" title="Filtro opcional e independiente. Si lo dejas vacío no afecta nada (se sigue filtrando solo por fecha de creación). Si seleccionas un período aquí, se agrega como filtro adicional sobre la fecha en que se activó el servicio.">📅 FECHA ACTIVACIÓN (OPCIONAL)</label>
                <div className="flex bg-white border border-slate-300 rounded-2xl p-1.5 shadow-inner">
                  <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                    value={filtros.fechaActivacionDesde} onChange={e => updateFiltro('fechaActivacionDesde', e.target.value)} />
                  <div className="text-slate-400 px-2 font-black self-center">-</div>
                  <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                    value={filtros.fechaActivacionHasta} onChange={e => updateFiltro('fechaActivacionHasta', e.target.value)} />
                  {(filtros.fechaActivacionDesde || filtros.fechaActivacionHasta) && (
                    <button
                      title="Quitar filtro de fecha de activación"
                      onClick={() => { updateFiltro('fechaActivacionDesde', ''); updateFiltro('fechaActivacionHasta', ''); }}
                      className="text-slate-400 hover:text-red-500 font-black px-1"
                    >✕</button>
                  )}
                </div>
              </div>

              {/* ASESOR — multi-select con nombres reales del backend */}
              <div className="lg:col-span-2 flex flex-col gap-2 min-w-0">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">ASESOR</label>
                <MultiSelectCanal
                  value={filtros.asesor}
                  onChange={vals => updateFiltro('asesor', vals)}
                  options={nombresAsesores}
                  accentColor="orange"
                  placeholder="TODOS LOS ASESORES"
                  searchable
                />
              </div>

              {/* SUPERVISOR */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">SUPERVISOR</label>
                <select className={selectCls} value={filtros.supervisor}
                  onChange={e => updateFiltro('supervisor', e.target.value)}>
                  <option value="">TODOS</option>
                  {nombresSupervisores.map((s) => (
                    <option key={s.nombre_grupo} value={s.nombre_grupo}>{s.nombre_grupo}</option>
                  ))}
                </select>
              </div>

              {/* ETAPA CRM */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">ETAPA CRM</label>
                <select className={selectCls} value={filtros.etapaCRM}
                  onChange={e => updateFiltro('etapaCRM', e.target.value)}>
                  <option value="">TODAS</option>
                  {(data.etapasCRM || []).map((etapa, i) => <option key={i} value={etapa}>{etapa}</option>)}
                </select>
              </div>

              {/* NETLIFE */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">NETLIFE</label>
                <select className={selectCls} value={filtros.estadoNetlife}
                  onChange={e => updateFiltro('estadoNetlife', e.target.value)}>
                  <option value="">TODOS</option>
                  <option value="ACTIVO">ACTIVO</option>
                  <option value="RECHAZADO">RECHAZADO</option>
                </select>
              </div>

              {/* ETAPA JOTFORM — dinámico */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">ETAPA JOTFORM</label>
                <select className={selectCls} value={filtros.etapaJotform}
                  onChange={e => updateFiltro('etapaJotform', e.target.value)}>
                  <option value="">TODAS</option>
                  {ETAPAS_JOTFORM.map((etapa, i) => <option key={i} value={etapa}>{etapa}</option>)}
                </select>
              </div>

              {/* REGULARIZACIÓN */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">REGULARIZACIÓN</label>
                <select className={selectCls} value={filtros.estadoRegularizacion}
                  onChange={e => updateFiltro('estadoRegularizacion', e.target.value)}>
                  <option value="">TODOS</option>
                  <option value="POR REGULARIZAR">POR REGULARIZAR</option>
                  <option value="REGULARIZADO">REGULARIZADO</option>
                </select>
              </div>

              {/* GESTIONABLES */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">⚙️ GESTIONABLES</label>
                <select className={selectCls} value={filtros.gestionables || ''}
                  onChange={e => updateFiltro('gestionables', e.target.value)}>
                  <option value="">TODOS</option>
                  <option value="si">SOLO GESTIONABLES</option>
                  <option value="no">NO GESTIONABLES</option>
                </select>
              </div>

              {/* ORIGEN (2026-08-18)
                  Antes este combo leia data.canales, que el backend de Velsa
                  NUNCA devolvia: la lista salia siempre vacia y el filtro no
                  servia para nada. Ahora lee data.origenes, que son los valores
                  reales de mv.origen (= bitrix_webhook_leads.source), ordenados
                  por volumen de leads. Viaja como ?origen=a,b,c y el backend lo
                  resuelve con match EXACTO. */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">📡 ORIGEN</label>
                <MultiSelectCanal
                  value={filtros.origen}
                  onChange={vals => updateFiltro('origen', vals)}
                  options={data.origenes || []}
                  accentColor="orange"
                />
              </div>

              {/* ID BITRIX */}
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">🔎 ID BITRIX</label>
                <input
                  type="text"
                  placeholder="Ej: 12345"
                  className="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 placeholder:text-slate-400 outline-none focus:border-orange-400 transition-colors w-full"
                  value={filtros.idBitrix}
                  onChange={(e) => updateFiltro("idBitrix", e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { setFiltrosAplicados(filtros); fetchDashboard(filtros); } }}
                />
              </div>

              <button onClick={() => {
                registrarFiltrosModulo('INDICADORES', filtros, 'Indicadores VELSA', 'VELSA');
                setFiltrosAplicados(filtros);
                fetchDashboard(filtros);
                // El detalle CRM ya no se pide aquí: se carga al abrir su visor.
              }} data-audit-manual="true" disabled={loading} aria-busy={loading} className="bg-orange-600 hover:bg-orange-500 disabled:opacity-70 disabled:cursor-wait text-white h-[42px] rounded-xl text-[10px] font-black shadow-lg shadow-orange-900/20 transition-all active:scale-95 uppercase">
                {loading ? "CARGANDO..." : "APLICAR FILTROS"}
              </button>
              <button onClick={generarInforme360} className="bg-stone-800 hover:bg-stone-700 text-white h-[42px] rounded-xl text-[10px] font-black shadow-lg transition-all active:scale-95 uppercase flex items-center justify-center gap-1.5">
                <span>📄</span> Informe 360°
              </button>
            </div>
          </div>

          {/* Banner de error de API */}
          {apiError && (
            <div className="mb-4 flex items-center gap-3 bg-red-50 border border-red-300 text-red-800 rounded-xl px-4 py-3 text-[11px] font-bold shadow-sm">
              <span className="text-lg">⚠️</span>
              <span className="flex-1">ERROR AL CARGAR DATOS: {apiError}</span>
              <button onClick={() => setApiError(null)} className="text-red-400 hover:text-red-600 font-black text-base leading-none">✕</button>
            </div>
          )}

          {/* ── Zona de datos: se atenúa mientras llega la respuesta nueva ──
              Los filtros quedan FUERA de este bloque a propósito, para que se
              puedan seguir tocando mientras carga. */}
          <div
            className={`fc-datos ${cargandoVisible ? 'fc-datos--stale' : ''}`}
            aria-busy={cargandoVisible}
          >

          {/* KPIs Mini — plegable (componente compartido). Plegado no se dibuja ninguna tarjeta. */}
          <SeccionPlegable id="kpis" empresa="VELSA" acento="naranja" titulo="Indicadores clave" contador={24} claseCuerpo="px-4 pb-4">
          <div className="grid grid-cols-2 md:grid-cols-5 lg:grid-cols-10 gap-3">
            {/* MISMO ORDEN Y NOMBRES QUE NOVONET (Indicadores.jsx).
                FILA 1 — Comercial (leads -> efectividad -> ingresos)
                FILA 2 — Activaciones y calidad
                Solo cambia la paleta (variant="stone"), para conservar la
                identidad visual de Velsa. */}
            <KpiMini index={0}  variant="stone" label="Leads Totales"        meta={metaDinamica(METAS_COMERCIALES_VELSA.leadsTotales, filtros.fechaDesde, filtros.fechaHasta)} real={stats.leadsGestionables}               color="border-l-orange-500" tooltip={TIP.leadsTotales} />
            <KpiMini index={1}  variant="stone" label="Gestionables"         meta={metaDinamica(METAS_COMERCIALES_VELSA.gestionables, filtros.fechaDesde, filtros.fechaHasta)} real={stats.gestionables}                    color="border-l-amber-500" tooltip={TIP.gestionables} />
            <KpiMini index={2}  variant="stone" label="% Leads Gestionables"   meta={METAS_COMERCIALES_VELSA.pctGestionables}                                                        real={`${stats.pctGestionablesVsTotales}%`}  color="border-l-orange-400" tooltip={TIP.pctGestionablesVsTotales} />
            <KpiMini index={3}  variant="stone" label="JOT / Leads Tot." meta={METAS_COMERCIALES_VELSA.efectVsLeads}                                                        real={`${stats.efectividadVsLeadsTotales}%`} color="border-l-amber-600" tooltip={TIP.efectividadVsLeadsTotales} />
            <KpiMini index={4}  variant="stone" label="Efectividad"   meta={METAS_COMERCIALES_VELSA.efectVsGestion}                                                        real={`${stats.efectividad}%`}               color="border-l-orange-600" tooltip={TIP.efectividad} />
            <KpiMini index={20} variant="stone" label="Efectividad efectiva" value={`${stats.efectividadEfectiva}%`} color="border-l-emerald-600" tooltip={TIP.efectividadEfectiva} />
            <KpiMini index={21} variant="stone" label="Efectividad ácida" value={`${stats.efectividadAcida}%`} color="border-l-red-600" tooltip={TIP.efectividadAcida} />
            <KpiMini index={5}  variant="stone" label="Descarte %"           meta={METAS_COMERCIALES_VELSA.descarte}                                                        real={`${stats.descartePorc}%`}              color="border-l-red-500" tooltip={TIP.descarte} invertido />
            <KpiMini index={6}  variant="stone" label="Ingresos CRM"         meta={metaDinamica(METAS_COMERCIALES_VELSA.ingresosCRM, filtros.fechaDesde, filtros.fechaHasta)} real={stats.ingresosCRM}                     color="border-l-orange-700" tooltip={TIP.ventasCRM} />
            <KpiMini index={7}  variant="stone" label="Ingresos CRM día"     meta={metaDinamica(METAS_COMERCIALES_VELSA.ingresosCRMDia, filtros.fechaDesde, filtros.fechaHasta)} real={stats.ventasDelDia}                    color="border-l-green-600" tooltip={TIP.ventasDelDia} />
            <KpiMini index={8}  variant="stone" label="Ingresos Jot día"     meta={metaDinamica(METAS_COMERCIALES_VELSA.ingresosJotDia, filtros.fechaDesde, filtros.fechaHasta)} real={stats.ventasDiaForm}                   color="border-l-orange-500" tooltip={TIP.ventasDiaForm} />
            <KpiMini index={9}  variant="stone" label="Ingresos Jot Seg."    meta={metaDinamica(METAS_COMERCIALES_VELSA.ingresosJotSeg, filtros.fechaDesde, filtros.fechaHasta)} real={stats.ventaSeguimiento}                color="border-l-amber-500" tooltip={TIP.ventaSeguimiento} />
            <KpiMini index={10} variant="stone" label="Ingresos Tot. Jot"    meta={metaDinamica(METAS_COMERCIALES_VELSA.ingresosTotJot, filtros.fechaDesde, filtros.fechaHasta)} real={stats.ingresosJotform}                 color="border-l-amber-600" tooltip={TIP.ingresosReales} />
            <KpiMini index={19} variant="stone" label="Ingresos Jot Efectivo" value={stats.ingresosJotEfectivo} color="border-l-lime-600" tooltip={TIP.ingresosJotEfectivo} />
            <KpiMini index={22} variant="stone" label="Ingresos Jot Ácido" value={stats.ingresosJotAcido} color="border-l-red-700" tooltip={TIP.ingresosJotAcido} />

            {/* FILA 2 — Activaciones y calidad */}
            <KpiMini index={11} variant="stone" label="Activas Mes"     meta={metaDinamica(METAS_COMERCIALES_VELSA.activasMes, filtros.fechaDesde, filtros.fechaHasta)} real={stats.activaMes} color="border-l-orange-500" tooltip={TIP.activaMes} />
            <KpiMini index={12} variant="stone" label="Activas Backlog" meta={metaDinamica(METAS_COMERCIALES_VELSA.activasBacklog, filtros.fechaDesde, filtros.fechaHasta)} real={stats.backlog}   color="border-l-amber-500" tooltip={TIP.backlog} />
            <KpiMini index={13} variant="stone" label="Activas Total"   meta={metaDinamica(METAS_COMERCIALES_VELSA.activasTotal, filtros.fechaDesde, filtros.fechaHasta)} real={stats.activas}   color="border-l-yellow-600" tooltip={TIP.activasTotal} />
            <KpiMini index={14} variant="stone" label="Tasa Inst."      meta={METAS_COMERCIALES_VELSA.tasaInstalacion} real={`${stats.tasaInstalacion}%`}         color="border-l-yellow-500" tooltip={TIP.tasaInstalacion} />
            <KpiMini index={15} variant="stone" label="Tarjeta %"       meta={METAS_COMERCIALES_VELSA.tarjeta} real={`${stats.tarjetaCredito}%`}          color="border-l-amber-400" tooltip={TIP.tarjeta} />
            <KpiMini index={16} variant="stone" label="3ra Edad %"      meta={METAS_COMERCIALES_VELSA.terceraEdad} real={`${stats.terceraEdad}%`}             color="border-l-rose-500" tooltip={TIP.terceraEdad} />
            <KpiMini index={17} variant="stone" label="3ra Edad Proyectada" meta={METAS_COMERCIALES_VELSA.terceraEdad} real={`${stats.terceraEdadProyectada}%`} color="border-l-fuchsia-500" tooltip={TIP.terceraEdadProyectada} />
            {/* ALINEACIÓN CON NOVONET (2026-08-17)
                Velsa tenía DOS tarjetas que Novonet no tiene:
                  · "Efic. Pauta" (efectividad_activas_vs_pauta) — Novonet la
                    RETIRÓ y la reemplazó por "JOT / Leads Tot." (index 3),
                    que ya está arriba. Tener las dos duplicaba el mismo
                    concepto con dos denominadores distintos y por eso los
                    números de Velsa nunca coincidían con los de Novonet.
                  · "Venta Servicio" — no existe en Novonet.
                Se reemplazan por la tarjeta 17 de Novonet para que ambas
                empresas tengan EXACTAMENTE las mismas 19 tarjetas (0-18). */}
            <KpiMini index={18} variant="stone" label="% Planes ≤600 Mbps" meta={METAS_COMERCIALES_VELSA.planesHasta600} real={`${stats.planesHasta600}%`} color="border-l-lime-600" tooltip={TIP.planesHasta600} />
            <KpiMini index={18} variant="stone" label="Por Regularizar"  value={stats.regularizar}       color="border-l-rose-500" tooltip={TIP.porRegularizar} />
          </div>
          </SeccionPlegable>

          {/* Tarjetas Etapas Jotform — plegable; el aviso de filtro activo queda visible en la barra. */}
          <SeccionPlegable
            id="etapas-jotform"
            empresa="VELSA"
            acento="naranja"
            titulo="Etapas Jotform"
            contador={`${(data.estadosNetlife || []).length} ETAPAS`}
            extra={filtros.etapaJotform && (
              <span className="bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full text-[8px] font-black uppercase whitespace-nowrap">
                FILTRO ACTIVO: {filtros.etapaJotform}
                <button onClick={() => updateFiltro('etapaJotform', '')} className="ml-1 text-orange-400 hover:text-red-500">✕</button>
              </span>
            )}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {(data.estadosNetlife || []).map((e, i) => (
                <div
                  key={i}
                  onClick={() => handleClickTarjetaJotform(e.estado)}
                  className={`px-3 py-3 rounded-xl flex justify-between items-center cursor-pointer transition-all duration-200 border ${filtros.etapaJotform === e.estado ? 'border-orange-400 shadow-lg shadow-orange-100 scale-[1.02]' : 'bg-white border-stone-100 hover:border-orange-200 hover:shadow-sm hover:scale-[1.01]'}`}
                  style={filtros.etapaJotform === e.estado ? {background:'linear-gradient(135deg,#fff7ed,#ffedd5)',borderColor:'#f97316'} : {}}
                >
                  <span className={`text-[9px] font-black uppercase leading-tight pr-2 ${filtros.etapaJotform === e.estado ? 'text-orange-700' : 'text-stone-600'}`}>{e.estado}</span>
                  <span className={`text-sm font-black px-2 py-1 rounded-lg shrink-0 ${filtros.etapaJotform === e.estado ? 'text-white' : 'text-orange-600 bg-orange-50'}`}
                    style={filtros.etapaJotform === e.estado ? {background:'linear-gradient(135deg,#ea580c,#c2410c)'} : {}}>{e.total}</span>
                </div>
              ))}
            </div>
          </SeccionPlegable>

          {/* Gráficas */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">

            {/* ── NUEVO: activaciones por fecha_activacion_date ── */}
            <ExpandableChart title={`ACTIVACIONES NETLIFE POR DÍA — TOTAL: ${totalActivacionesDia}`} className="flex flex-col bg-white p-6 rounded-2xl border border-violet-200 shadow-sm hover:shadow-md transition-shadow duration-300" modalHeight={580}>
              <h3 className="text-[10px] font-black text-violet-600 mb-4 italic tracking-widest flex items-center gap-2 flex-wrap uppercase">
                <span className="w-2 h-2 bg-violet-500 rounded-full animate-pulse shrink-0"></span>
                ACTIVACIONES POR FECHA DE ACTIVACIÓN NETLIFE
                <span className="ml-2 bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full text-[8px] font-black">TOTAL: {totalActivacionesDia}</span>
                <span className="ml-auto flex items-center gap-2 text-[9px] text-stone-400 font-bold not-italic">
                  <span className="flex items-center gap-1"><span className="w-3 h-2 bg-violet-500 rounded inline-block"></span> ACTIVACIONES</span>
                </span>
              </h3>
              <p className="text-[8px] text-stone-400 font-bold mb-3 uppercase tracking-wider">
                Fecha usada: <span className="text-violet-600">fecha_activacion_date</span> — independiente de los KPIs existentes
              </p>

              {/* ── Filtros exclusivos para este gráfico ── */}
              <div className="flex flex-wrap gap-2 mb-3 items-end p-3 bg-violet-50 rounded-xl border border-violet-100">
                <div className="flex flex-col gap-1">
                  <label className="text-[7px] font-black text-violet-600 uppercase tracking-wider">DESDE</label>
                  <input
                    type="date"
                    value={filtroActiv.desde}
                    onChange={e => setFiltroActiv(prev => ({ ...prev, desde: e.target.value }))}
                    className="text-[9px] font-bold border border-violet-200 rounded-lg px-2 py-[7px] bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-violet-400"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[7px] font-black text-violet-600 uppercase tracking-wider">HASTA</label>
                  <input
                    type="date"
                    value={filtroActiv.hasta}
                    onChange={e => setFiltroActiv(prev => ({ ...prev, hasta: e.target.value }))}
                    className="text-[9px] font-bold border border-violet-200 rounded-lg px-2 py-[7px] bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-violet-400"
                  />
                </div>
                <div className="flex flex-col gap-1 min-w-[140px]">
                  <label className="text-[7px] font-black text-violet-600 uppercase tracking-wider">ESTADO ACTIVACIÓN</label>
                  <select
                    value={filtroActiv.estado}
                    onChange={e => setFiltroActiv(prev => ({ ...prev, estado: e.target.value }))}
                    className="text-[9px] font-bold border border-violet-200 rounded-lg px-2 py-[7px] bg-white text-slate-700 focus:outline-none focus:ring-1 focus:ring-violet-400"
                  >
                    <option value="">TODOS LOS ESTADOS</option>
                    {(data.etapasJotform || []).map((e, i) => (
                      <option key={i} value={e}>{e}</option>
                    ))}
                  </select>
                </div>
                <button
                  onClick={() => fetchActivacionesFiltradas(filtroActiv)}
                  disabled={loadingActiv}
                  className="px-3 py-[7px] bg-violet-600 hover:bg-violet-700 disabled:opacity-50 text-white rounded-lg text-[9px] font-black uppercase tracking-wider transition-colors"
                >
                  {loadingActiv ? '...' : 'FILTRAR'}
                </button>
                {activacionesFiltradas !== null && (
                  <button
                    onClick={() => { setActivacionesFiltradas(null); setFiltroActiv({ desde: getFechaHoyEcuador(), hasta: getFechaHoyEcuador(), estado: '' }); }}
                    className="px-3 py-[7px] bg-stone-200 hover:bg-stone-300 text-stone-700 rounded-lg text-[9px] font-black uppercase tracking-wider transition-colors"
                  >
                    LIMPIAR
                  </button>
                )}
              </div>

              {/* mt-auto: la gráfica se pega al fondo de la tarjeta para que las dos
                  gráficas de la fila queden al mismo ras (2026-12-17). */}
              <div className="mt-auto"><ChartArea h={300}><GraficoActivacionesDia /></ChartArea></div>
            </ExpandableChart>

            <ExpandableChart title={`PRODUCCIÓN POR DÍA (CERRADOS) — TOTAL: ${totalBarrasDia}`} className="flex flex-col bg-white p-6 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-shadow duration-300" modalHeight={580}>
              <h3 className="text-[10px] font-black text-orange-600 mb-8 italic tracking-widest flex items-center gap-2 flex-wrap uppercase">
                <span className="w-2 h-2 bg-orange-500 rounded-full animate-pulse shrink-0"></span>
                PRODUCCIÓN POR DÍA (CERRADOS)
                <span className="ml-2 bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full text-[8px] font-black">TOTAL: {totalBarrasDia}</span>
                <span className="ml-auto flex items-center gap-2 text-[9px] text-stone-400 font-bold not-italic">
                  <span className="w-3 h-2 bg-orange-500 rounded inline-block"></span> REAL
                  <span className="w-3 h-2 bg-amber-400 rounded inline-block"></span> ACTIVOS
                  <span className="w-3 h-2 bg-red-500/50 rounded inline-block"></span> FALTA
                  <span className="w-4 border-t-2 border-dashed border-orange-400 inline-block"></span> META 65
                </span>
              </h3>
              {/* mt-auto: la gráfica se pega al fondo de la tarjeta para que las dos
                  gráficas de la fila queden al mismo ras (2026-12-17). */}
              <div className="mt-auto"><ChartArea h={300}><GraficoBarrasDia /></ChartArea></div>
            </ExpandableChart>

            <ExpandableChart title={`EMBUDO DE CONVERSIÓN — TOTAL: ${totalBaseEmbudo}`} className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-shadow duration-300" modalHeight={580}>
              <h3 className="text-[10px] font-black text-orange-600 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
                <span className="w-2 h-2 bg-orange-500 rounded-full animate-pulse"></span>
                EMBUDO DE CONVERSIÓN
                <span className="ml-2 bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full text-[8px] font-black">TOTAL: {totalBaseEmbudo}</span>
              </h3>
              <ChartArea h={300}><GraficoEmbudo /></ChartArea>
            </ExpandableChart>

            <ExpandableChart title="PLANES POR CATEGORÍA — VELSA" className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm hover:shadow-md transition-shadow duration-300" modalHeight={580}>
              <h3 className="text-[10px] font-black text-amber-600 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
                <span className="w-2 h-2 bg-amber-500 rounded-full animate-pulse"></span>
                PLANES POR CATEGORÍA — INGRESADOS / ACTIVOS
              </h3>
              <p className="text-[8px] font-bold text-slate-400 mb-2 uppercase">VELOCIDAD = RANGO DE REFERENCIA FIJO POR CATEGORÍA, NO POR VENTA INDIVIDUAL. % = PARTICIPACIÓN SOBRE EL TOTAL DE PLANES (SERV. ADICIONALES SOBRE EL MISMO TOTAL).</p>
              <TablaPlanesPorCategoriaDash />
            </ExpandableChart>
          </div>

          {/* Secciones plegables (2026-12-17): plegadas no se dibujan. */}
          <SeccionPlegable id="origenes-etapas" empresa="VELSA" acento="naranja" titulo="Leads por origen y etapa" contador={`${numOrigenes} ORÍGENES`} conMarco={false}>
            <TablaOrigenesEtapas filas={data.origenesEtapasDia} periodo={data.periodoOrigenes} loading={loading} />
          </SeccionPlegable>
          {/* Tablas */}
          {/* Misma estructura que Novonet (Excel de gerencia). Velsa no tiene
              equipos: todo el personal responde a las dos supervisoras. */}
          <SeccionPlegable id="kpi-supervisor" empresa="VELSA" acento="naranja" titulo="KPI por supervisor" contador={`${(kpiComercial.supervisores || []).length} REGISTROS`} conMarco={false}>
            <TablaKpiComercial
              titulo="KPI POR SUPERVISOR"
              filas={kpiComercial.supervisores}
              total={kpiComercial.total}
              contexto={kpiComercial}
            />
          </SeccionPlegable>
          <SeccionPlegable id="kpi-asesor" empresa="VELSA" acento="naranja" titulo="KPI por asesor" contador={`${(kpiComercial.asesores || []).length} REGISTROS`} conMarco={false}>
            <TablaKpiComercial
              titulo="KPI POR ASESOR"
              filas={kpiComercial.asesores}
              total={kpiComercial.total}
              contexto={kpiComercial}
              agrupado={true}
              tamano="grande"
            />
          </SeccionPlegable>
          <div className="grid grid-cols-1 gap-4">
            <DataVisor
              title="DETALLE BASE CRM"
              data={dataCRMDetalle}
              color="bg-stone-600"
              estadoCarga={crmCargando ? 'cargando' : (crmClave === JSON.stringify(filtrosAplicados) ? undefined : 'pendiente')}
              onToggle={(abierto) => { crmAbiertoRef.current = abierto; if (abierto) asegurarDetalleCRM(); }}
              onDownload={async () => { const filas = await asegurarDetalleCRM(); if (filas) descargarExcel("CRM", filas); }}
            />
            <DataVisor title="DETALLE BASE JOTFORM (NETLIFE)" data={data.dataNetlife} onDownload={() => descargarExcel("JOTFORM")} color="bg-orange-600" />
          </div>

          </div>{/* ── fin zona de datos ── */}
        </div>

      ) : tabActiva === "MONITOREO" ? (
        <div className="animate-in slide-in-from-right-5 duration-500 space-y-6">
          <div className="text-white p-5 rounded-2xl flex justify-between items-center shadow-xl" style={{background:'linear-gradient(135deg,#ea580c,#c2410c)',boxShadow:'0 8px 32px rgba(234,88,12,.25)'}}>
            <div>
              <h2 className="text-lg font-black italic tracking-tighter flex items-center gap-2 uppercase">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-orange-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-orange-500"></span>
                </span>
                MONITOREO DE GESTIÓN EN VIVO
              </h2>
              <p className="text-[9px] font-bold text-orange-300 tracking-[0.2em] uppercase">DATOS ACUMULADOS DEL MES Y DÍA ACTUAL</p>
            </div>
            <button onClick={fetchMonitoreo} className="bg-white/10 hover:bg-white/20 px-6 py-2 rounded-xl text-[10px] font-black backdrop-blur-sm transition-all border border-white/20 uppercase">
              {loading ? "ACTUALIZANDO..." : "FORZAR RECARGA"}
            </button>
          </div>

          {/* Monitoreo rediseñado (2026-12-18): todo del DÍA, barras horizontales
              tipo ranking. Supervisores arriba (son pocos), asesores debajo. */}
          <div className="flex flex-col gap-6">
            <ExpandableChart title="SUPERVISORES — GESTIONABLES VS INGRESOS HOY" className="bg-white p-5 rounded-2xl border border-slate-200 shadow-md"
              modalHeight={Math.max(420, altoRanking(rankingSupervisores.filas.length, 56, 140))}>
              <h3 className="text-[10px] font-black text-orange-500 mb-4 italic tracking-widest flex items-center gap-2 flex-wrap uppercase">
                <span className="w-2 h-2 bg-orange-500 rounded-full animate-pulse shrink-0"></span>
                SUPERVISORES — GESTIONABLES VS INGRESOS HOY
                <span className="ml-auto flex items-center gap-3 text-[9px] not-italic font-bold text-stone-500 normal-case tracking-normal">
                  <span className="flex items-center gap-1"><span className="w-3 h-2 rounded inline-block" style={{ background: COLOR_GEST_HOY }}></span> Gestionables hoy</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-2 rounded inline-block" style={{ background: COLOR_JOT_HOY }}></span> Ingresos JOT hoy</span>
                  <span className="text-stone-400">· Derecha: JOT de gestionables · % efectividad</span>
                </span>
              </h3>
              <ChartArea h={altoRanking(rankingSupervisores.filas.length, 48, 120)}>
                <GraficoRankingMonitoreo ranking={rankingSupervisores} barra={14} />
              </ChartArea>
              {rankingSupervisores.sinActividad > 0 && (
                <p className="mt-2 text-[9px] font-bold text-stone-400 uppercase tracking-wider">
                  {rankingSupervisores.sinActividad} supervisor(es) sin gestión hoy
                </p>
              )}
            </ExpandableChart>

            <ExpandableChart title="ASESORES — GESTIONABLES VS INGRESOS HOY" className="bg-white p-5 rounded-2xl border border-slate-200 shadow-md"
              modalHeight={Math.max(580, altoRanking(rankingAsesores.filas.length, 34, 160))}>
              <h3 className="text-[10px] font-black text-amber-500 mb-4 italic tracking-widest flex items-center gap-2 flex-wrap uppercase">
                <span className="w-2 h-2 bg-amber-500 rounded-full animate-pulse shrink-0"></span>
                ASESORES — GESTIONABLES VS INGRESOS HOY
                <span className="ml-auto flex items-center gap-3 text-[9px] not-italic font-bold text-stone-500 normal-case tracking-normal">
                  <span className="flex items-center gap-1"><span className="w-3 h-2 rounded inline-block" style={{ background: COLOR_GEST_HOY }}></span> Gestionables hoy</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-2 rounded inline-block" style={{ background: COLOR_JOT_HOY }}></span> Ingresos JOT hoy</span>
                  <span className="text-stone-400">· Derecha: JOT de gestionables · % efectividad</span>
                </span>
              </h3>
              <ChartArea h={altoRanking(rankingAsesores.filas.length, 30, 160)}>
                <GraficoRankingMonitoreo ranking={rankingAsesores} />
              </ChartArea>
              {rankingAsesores.sinActividad > 0 && (
                <p className="mt-2 text-[9px] font-bold text-stone-400 uppercase tracking-wider">
                  {rankingAsesores.sinActividad} asesor(es) sin gestión hoy
                </p>
              )}
            </ExpandableChart>
          </div>

          <DailyMonitoringTable title="CONTROL OPERATIVO: SUPERVISORES" data={monitoreoData.supervisores} />
          <DailyMonitoringTable title="CONTROL OPERATIVO: ASESORES" data={monitoreoData.asesores} hasScroll={true} />
        </div>

      ) : tabActiva === "REPORTE180" ? (
        <Reporte180
          data={reporte180Data}
          filtros={filtros180}
          setFiltros={setFiltros180}
          onFetch={fetchReporte180}
          loading={loading}
          etapasCRM={data.etapasCRM}
          ETAPAS_JOTFORM={ETAPAS_JOTFORM}
          nombresAsesores={nombresAsesores}
          nombresSupervisores={nombresSupervisores}
          filtrosAplicados={filtrosAplicados180}
        />
      ) : tabActiva === "EFECTIVIDAD" ? (
        <EfectividadDiaria empresa="velsa" />
      ) : (
        <ConsultaDescargaVelsa />
      )}
    </div>
  );
}

// ======================================================
// CONSULTA Y DESCARGA — VELSA
// ======================================================
const COLUMNAS_VELSA = [
  { header: 'FECHA DE CARGA A JOT',                    field: 'created_at' },
  { header: 'ID NEGOCIACIÓN',                           field: 'id_bitrix_ghl' },
  { header: 'CODIGO EJECUTIVO',                         field: 'codigo_asesor' },
  { header: 'NOMBRE COMPLETO ASESOR',                    field: 'nombre_completo_asesor' },
  { header: 'PLAN. CASA',                               field: 'plan_casa' },
  { header: 'PLAN. PROFESIONAL.',                       field: 'plan_profesional' },
  { header: 'PLAN PYME',                                field: 'plan_pyme' },
  { header: 'PLAN HOGAR ADULTO MAYOR',                  field: 'plan_hogar_adulto_mayor' },
  { header: 'PLAN GAMER',                               field: 'plan_gamer' },
  { header: 'APLICA DESCUENTO (3ERA EDAD O CONADIS)',   field: 'aplica_descuento' },
  { header: 'ADICIONAL',                                field: 'servicio_normales' },
  { header: 'LOGIN',                                    field: 'inicio_sesion_netlife' },
  { header: 'ESTADO DE NETLIFE',                        field: 'estado_venta_netlife' },
  { header: 'FORMA DE PAGO',                            field: 'forma_pago' },
  { header: 'FECHA DE INGRESO A TELCOS',                field: 'fecha_ingresa_telcos' },
  { header: 'FECHA DE ASIGNACIÓN EN TELCOS',            field: 'fecha_agenda' },
  { header: 'FECHA DE ACTIVACIÓN EN TELCOS',            field: 'fecha_activacion_telcos' },
  { header: 'PROVINCIA',                                field: 'provincia' },
  { header: 'CIUDAD',                                   field: 'ciudad' },
  { header: 'OBSERVACIÓN DE LA VENTA',                  field: 'observacion_venta' },
  { header: 'ESTADO DE REGULARIZACIÓN',                 field: 'estado_regularizacion_novo' },
  { header: 'DETALLE DE REGULARIZACIÓN',                field: 'detalle_regularizacion' },
  { header: 'COBRO TC CLIENTE',                         field: null },
];

const COLUMNAS_CONSULTA_VELSA = [
  { header: 'DISTRIBUIDOR', field: 'DISTRIBUIDOR' },
  { header: 'ID CRM', field: 'ID_CRM' }, { header: 'ID JOT', field: 'ID_JOT' },
  { header: 'ETAPA BITRIX', field: 'ETAPA' }, { header: 'FECHA DE CREACIÓN BITRIX', field: 'FECHA_CREACION' },
  { header: 'ASESOR RESPONSABLE BITRIX', field: 'ASESOR' }, { header: 'SUPERVISOR ASIGNADO', field: 'SUPERVISOR_ASIGNADO' },
  { header: 'ORIGEN', field: 'ORIGEN' }, { header: 'FECHA DE CREACIÓN JOTFORM', field: 'FECHA_CREACION_JOT' },
  { header: 'FECHA DE ASIGNACIÓN', field: 'FECHA_ASIGNACION' }, { header: 'FECHA DE ACTIVACIÓN', field: 'FECHA_ACTIVACION' },
  { header: 'CÓDIGO ASESOR JOTFORM', field: 'COD_ASESOR_JOT' }, { header: 'ASESOR USUARIO', field: 'ASESOR_USUARIO' },
  { header: 'LOGIN', field: 'LOGIN' }, { header: 'ESTADO NETLIFE', field: 'ESTADO_NETLIFE' },
  { header: 'INGRESO TELCOS', field: 'INGRESO_TELCOS' }, { header: 'ESTADO REGULARIZACIÓN', field: 'ESTADO_REGULARIZACION' },
  { header: 'OBSERVACIÓN REGULARIZACIÓN', field: 'OBSERV_REGULARIZACION' }, { header: 'NOVEDADES ATC', field: 'NOVEDADES_ATC' },
  { header: 'TIPO PLAN', field: 'TIPO_PLAN' }, { header: 'VELOCIDAD', field: 'VELOCIDAD' },
  { header: 'EMPAQUETADO', field: 'EMPAQUETADO' }, { header: 'SERVICIO ADICIONAL (FACTURADO)', field: 'SERVICIO_ADICIONAL_FACTURADO' },
  { header: 'FORMA DE PAGO', field: 'FORMA_PAGO' }, { header: 'APLICA DESCUENTO', field: 'APLICA_DESCUENTO' },
  { header: 'OBSERVACIÓN DE LA VENTA', field: 'OBSERVACION' },
  { header: 'PROVINCIA', field: 'PROVINCIA' }, { header: 'CIUDAD', field: 'CIUDAD' },
];

function ConsultaDescargaVelsa() {
  const hoy = new Date().toISOString().split('T')[0];
  const [fechaDesde, setFechaDesde] = useState(hoy);
  const [fechaHasta, setFechaHasta] = useState(hoy);
  const [fechaActivacionDesde, setFechaActivacionDesde] = useState('');
  const [fechaActivacionHasta, setFechaActivacionHasta] = useState('');
  const [asesor, setAsesor] = useState('');
  const [loginNetlife, setLoginNetlife] = useState('');
  const [idBitrix, setIdBitrix] = useState('');
  const [busquedaGeneral, setBusquedaGeneral] = useState('');
  const [busquedaAplicada, setBusquedaAplicada] = useState('');
  const [loading,    setLoading]    = useState(false);
  const [rows,       setRows]       = useState(null);
  const [error,      setError]      = useState(null);

  const consultar = async () => {
    if (fechaActivacionDesde && fechaActivacionHasta && fechaActivacionDesde > fechaActivacionHasta) {
      setError('La fecha inicial de activación no puede ser posterior a la fecha final.');
      return;
    }
    setLoading(true); setError(null); setRows(null);
    try {
      const params = new URLSearchParams({ fechaDesde, fechaHasta });
      if (fechaActivacionDesde) params.set('fechaActivacionDesde', fechaActivacionDesde);
      if (fechaActivacionHasta) params.set('fechaActivacionHasta', fechaActivacionHasta);
      if (asesor.trim()) params.set('asesor', asesor.trim());
      if (loginNetlife.trim()) params.set('loginNetlife', loginNetlife.trim());
      if (idBitrix.trim()) params.set('idBitrix', idBitrix.trim());
      if (busquedaGeneral.trim()) params.set('busquedaGeneral', busquedaGeneral.trim());
      const res = await fetch(`${import.meta.env.VITE_API_URL}/api/indicadores-velsa/consulta-descarga?${params.toString()}`);
      const result = await res.json();
      if (result.success) {
        setRows((result.rows || result.registros || []).map(row => ({ ...row, DISTRIBUIDOR: 'VELSA' })));
        setBusquedaAplicada(busquedaGeneral.trim());
      }
      else setError(result.error || 'Error al consultar');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const descargarExcel = () => {
    if (!rows || rows.length === 0) return;
    const header = COLUMNAS_CONSULTA_VELSA.map(c => c.header);
    const data_  = rows.map(row =>
      COLUMNAS_CONSULTA_VELSA.map(c => {
        if (!c.field) return '';
        const v = row[c.field];
        if (v === null || v === undefined) return '';
        if (c.field.startsWith('fecha') || c.field === 'created_at' || c.field === 'ingreso_telcos_vendedores') {
          try { return new Date(v).toLocaleDateString('es-EC'); } catch { return String(v); }
        }
        return v;
      })
    );
    const ws = XLSX.utils.aoa_to_sheet([header, ...data_]);
    ws['!cols'] = COLUMNAS_CONSULTA_VELSA.map(() => ({ wch: 22 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Velsa');
    const sufijoActivacion = fechaActivacionDesde || fechaActivacionHasta
      ? `_Activacion_${fechaActivacionDesde || 'inicio'}_${fechaActivacionHasta || 'fin'}`
      : '';
    XLSX.writeFile(wb, `Consulta_Velsa_${fechaDesde}_${fechaHasta}${sufijoActivacion}.xlsx`);
  };

  return (
    <div className="animate-in slide-in-from-right-5 duration-500 space-y-5">
      {/* Header panel */}
      <div className="bg-[#1A3A6E] text-white p-5 rounded-2xl flex justify-between items-center shadow-xl border-b-4 border-[#0f2550]">
        <div>
          <h2 className="text-lg font-black italic tracking-tighter flex items-center gap-2 uppercase">📥 CONSULTA Y DESCARGA — VELSA</h2>
          <p className="text-[9px] font-bold text-blue-300 tracking-[0.2em] uppercase mt-1">VELSA · Carga JOT + activación</p>
        </div>
        <div className="text-right text-[9px] text-blue-300">
          {rows !== null && <div className="text-lg font-black text-white">{rows.length.toLocaleString()} registros</div>}
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-5">
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
          <div className="flex flex-wrap items-end gap-4">
            <div className="mr-1 self-center">
              <p className="text-[9px] font-black uppercase tracking-widest text-amber-800">Fecha de activación</p>
              <p className="text-[9px] text-amber-700">Opcional; filtra la consulta y el Excel.</p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Desde</label>
              <input type="date" value={fechaActivacionDesde} onChange={e => setFechaActivacionDesde(e.target.value)}
                className="border border-amber-300 bg-white rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Hasta</label>
              <input type="date" value={fechaActivacionHasta} onChange={e => setFechaActivacionHasta(e.target.value)}
                className="border border-amber-300 bg-white rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100" />
            </div>
            {(fechaActivacionDesde || fechaActivacionHasta) && (
              <button type="button" onClick={() => { setFechaActivacionDesde(''); setFechaActivacionHasta(''); }}
                className="h-[38px] px-4 rounded-xl text-[9px] font-black uppercase text-amber-800 hover:bg-amber-100 transition-colors">
                Limpiar activación
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Fecha Inicio (JOT)</label>
            <input type="date" value={fechaDesde} onChange={e => setFechaDesde(e.target.value)}
              className="border border-stone-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Fecha Fin (JOT)</label>
            <input type="date" value={fechaHasta} onChange={e => setFechaHasta(e.target.value)}
              className="border border-stone-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <div className="flex flex-col gap-1 min-w-[175px]">
            <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Asesor</label>
            <input value={asesor} onChange={e => setAsesor(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && consultar()}
              placeholder="Código/nombre asesor"
              className="h-[42px] border border-stone-300 rounded-xl px-3 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <div className="flex flex-col gap-1 min-w-[160px]">
            <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Login Netlife</label>
            <input value={loginNetlife} onChange={e => setLoginNetlife(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && consultar()}
              placeholder="Login Netlife"
              className="h-[42px] border border-stone-300 rounded-xl px-3 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <div className="flex flex-col gap-1 min-w-[145px]">
            <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">ID Bitrix</label>
            <input value={idBitrix} onChange={e => setIdBitrix(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && consultar()}
              placeholder="ID Bitrix"
              className="h-[42px] border border-stone-300 rounded-xl px-3 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <button onClick={consultar} disabled={loading}
            className="h-[42px] px-6 rounded-xl text-[10px] font-black uppercase text-white bg-[#1A3A6E] hover:bg-[#0f2550] shadow transition-all active:scale-95 disabled:opacity-60">
            {loading ? '⏳ Consultando...' : '🔍 Consultar'}
          </button>
          <div className="flex flex-col gap-1 min-w-[225px]">
            <label className="text-[9px] font-black text-stone-500 uppercase tracking-widest">Búsqueda general</label>
            <input value={busquedaGeneral} onChange={e => setBusquedaGeneral(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && consultar()}
              placeholder="Asesor, login, ID negociación o estado"
              className="h-[42px] border border-stone-300 rounded-xl px-3 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          {rows !== null && rows.length > 0 && (
            <button onClick={descargarExcel}
              className="h-[42px] px-6 rounded-xl text-[10px] font-black uppercase text-white bg-emerald-600 hover:bg-emerald-700 shadow transition-all active:scale-95 flex items-center gap-2">
              ⬇️ Descargar Excel ({rows.length.toLocaleString()} filas)
            </button>
          )}
        </div>
        {busquedaAplicada && rows !== null && (
          <p className="mt-3 text-[10px] font-bold text-stone-500">Búsqueda aplicada: <span className="text-[#1A3A6E]">{busquedaAplicada}</span></p>
        )}
        {error && <p className="mt-3 text-[10px] font-bold text-red-600 bg-red-50 px-4 py-2 rounded-lg">⚠️ {error}</p>}
      </div>

      {/* Tabla preview */}
      {rows !== null && (
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-stone-100 flex justify-between items-center bg-stone-50">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#1A3A6E]">
              Vista previa — {Math.min(rows.length, 200)} de {rows.length.toLocaleString()} registros
            </span>
            <span className="text-[9px] text-stone-400">El Excel contiene todos los registros</span>
          </div>
          {rows.length === 0 ? (
            <div className="py-16 text-center text-stone-400 text-sm">No se encontraron registros para el período seleccionado.</div>
          ) : (
            <div className="overflow-auto max-h-[500px]">
              <table className="text-[8px] font-mono border-collapse w-full whitespace-nowrap">
                <thead className="sticky top-0 z-10">
                  <tr>
                    {COLUMNAS_CONSULTA_VELSA.map((c, i) => (
                      <th key={i} className="px-3 py-2 text-left font-black uppercase tracking-widest border-b border-r border-stone-200 last:border-r-0"
                        style={{ background: '#1A3A6E', color: '#fff', minWidth: '120px', fontSize: '7px' }}>
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 200).map((row, ri) => (
                    <tr key={ri} className={ri % 2 === 0 ? 'bg-white' : 'bg-amber-50/30'}>
                      {COLUMNAS_CONSULTA_VELSA.map((c, ci) => {
                        let val = c.field ? row[c.field] : '';
                        if (val !== null && val !== undefined && (c.field?.startsWith('fecha') || c.field === 'created_at' || c.field === 'ingreso_telcos_vendedores')) {
                          try { val = new Date(val).toLocaleDateString('es-EC'); } catch {}
                        }
                        return (
                          <td key={ci} className="px-3 py-1.5 border-b border-r border-stone-100 last:border-r-0 text-stone-600 max-w-[200px] truncate">
                            {val ?? ''}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {!rows && !loading && (
        <div className="flex flex-col items-center justify-center py-20 gap-4">
          <div className="w-16 h-16 rounded-2xl flex items-center justify-center text-3xl bg-blue-50">📥</div>
          <div className="text-sm font-black text-stone-500">Selecciona el período y presiona "Consultar"</div>
          <div className="text-xs text-stone-400 text-center max-w-sm">Filtra por fecha de carga en JOT y, opcionalmente, por fecha de activación.</div>
        </div>
      )}
    </div>
  );
}

// ======================================================
// REPORTE 180°
// ======================================================
// nombresAsesores / nombresSupervisores llegan como props: antes se usaban aquí
// sin recibirlas (viven en ReporteVelsa) y la pestaña se caía con
// "ReferenceError: nombresAsesores is not defined" (corregido 2026-12-18).
function Reporte180({ data, filtros, setFiltros, onFetch, loading, etapasCRM, ETAPAS_JOTFORM, nombresAsesores = [], nombresSupervisores = [], filtrosAplicados = filtros }) {
  // mapaCalor ya no se usa: el backend siempre lo enviaba vacío (2026-12-18).
  const { kpis, embudoCRM, embudoJotform, planesPorCategoria } = data;
  const METAS_BASE = { ingresos_jot: METAS_COMERCIALES_VELSA.ingresosTotJot, ventas_activas: METAS_COMERCIALES_VELSA.activasTotal, ventas_servicio: 0, pct_descarte: 27, pct_efectividad: 41, pct_tercera_edad: 15 };
  const METAS = {
    ingresos_jot:     metaDinamica(METAS_BASE.ingresos_jot,     filtros.fechaDesde, filtros.fechaHasta),
    ventas_activas:   metaDinamica(METAS_BASE.ventas_activas,   filtros.fechaDesde, filtros.fechaHasta),
    ventas_servicio:  metaDinamica(METAS_BASE.ventas_servicio,  filtros.fechaDesde, filtros.fechaHasta),
    pct_descarte:     METAS_BASE.pct_descarte,
    pct_efectividad:  METAS_BASE.pct_efectividad,
    pct_tercera_edad: METAS_BASE.pct_tercera_edad,
  };
  const COLORES_EMBUDO_CRM = ['#92400e','#b45309','#d97706','#f59e0b','#fbbf24','#fde68a'];
  const COLORES_EMBUDO_JOT = ['#065f46','#047857','#059669','#10b981','#34d399','#6ee7b7'];

  const totalBaseEmbudoCRM = (embudoCRM || []).reduce((acc, item) => acc + Number(item.total || 0), 0) || 1;
  const totalBaseEmbudoJOT = (embudoJotform || []).reduce((acc, item) => acc + Number(item.total || 0), 0) || 1;

  const CustomFunnelLabelCRM = ({ x, y, width, height, index }) => { if (height < 22) return null; const item = (embudoCRM || [])[index]; if (!item) return null; const pct = ((Number(item.total) / totalBaseEmbudoCRM) * 100).toFixed(1); return <text x={x + width / 2} y={y + height / 2} fill="#ffffff" textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight="900">{`${item.etapa} = ${item.total} (${pct}%)`}</text>; };
  const CustomFunnelLabelJOT = ({ x, y, width, height, index }) => { if (height < 22) return null; const item = (embudoJotform || [])[index]; if (!item) return null; const pct = ((Number(item.total) / totalBaseEmbudoJOT) * 100).toFixed(1); return <text x={x + width / 2} y={y + height / 2} fill="#ffffff" textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight="900">{`${item.etapa} = ${item.total} (${pct}%)`}</text>; };

  // ── Helper: actualiza filtro 180; la consulta se ejecuta al presionar "APLICAR FILTROS" ─
  const updateFiltro180 = (campo, valor) => {
    setFiltros(prev => ({ ...prev, [campo]: valor }));
  };

  const inputCls = "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 outline-none focus:border-amber-500 transition-colors uppercase";
  const selectCls = "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 outline-none uppercase focus:border-amber-500";

  const GraficoEmbudoCRM = () => (
    <div className="flex gap-4 h-full">
      <div className="flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <FunnelChart>
            <Funnel data={embudoCRM || []} dataKey="total" nameKey="etapa" isAnimationActive={false} label={CustomFunnelLabelCRM}>
              {(embudoCRM || []).map((_, index) => <Cell key={`crm-${index}`} fill={COLORES_EMBUDO_CRM[index % COLORES_EMBUDO_CRM.length]} />)}
            </Funnel>
            <Tooltip contentStyle={{ backgroundColor: '#0c0a09', border: 'none', borderRadius: '8px', fontSize: '10px' }} />
          </FunnelChart>
        </ResponsiveContainer>
      </div>
      <div className="w-[180px] overflow-y-auto flex flex-col gap-1.5 py-1 pr-1">
        {(embudoCRM || []).slice(0, 15).map((entry, index) => {
          const pct = ((Number(entry.total) / totalBaseEmbudoCRM) * 100).toFixed(1);
          return <div key={index} className="flex items-center gap-2 min-w-0"><div className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: COLORES_EMBUDO_CRM[index % COLORES_EMBUDO_CRM.length] }} /><span className="text-[8px] text-stone-400 truncate leading-tight flex-1 uppercase">{entry.etapa}</span><span className="text-[8px] font-black text-slate-800 shrink-0">{entry.total}</span><span className="text-[8px] font-bold text-stone-500 shrink-0">({pct}%)</span></div>;
        })}
      </div>
    </div>
  );

  const GraficoEmbudoJOT = () => (
    <div className="flex gap-4 h-full">
      <div className="flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <FunnelChart>
            <Funnel data={embudoJotform || []} dataKey="total" nameKey="etapa" isAnimationActive={false} label={CustomFunnelLabelJOT}>
              {(embudoJotform || []).map((_, index) => <Cell key={`jot-${index}`} fill={COLORES_EMBUDO_JOT[index % COLORES_EMBUDO_JOT.length]} />)}
            </Funnel>
            <Tooltip contentStyle={{ backgroundColor: '#0c0a09', border: 'none', borderRadius: '8px', fontSize: '10px' }} />
          </FunnelChart>
        </ResponsiveContainer>
      </div>
      <div className="w-[180px] overflow-y-auto flex flex-col gap-1.5 py-1 pr-1">
        {(embudoJotform || []).slice(0, 15).map((entry, index) => {
          const pct = ((Number(entry.total) / totalBaseEmbudoJOT) * 100).toFixed(1);
          return <div key={index} className="flex items-center gap-2 min-w-0"><div className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: COLORES_EMBUDO_JOT[index % COLORES_EMBUDO_JOT.length] }} /><span className="text-[8px] text-stone-400 truncate leading-tight flex-1 uppercase">{entry.etapa}</span><span className="text-[8px] font-black text-slate-800 shrink-0">{entry.total}</span><span className="text-[8px] font-bold text-stone-500 shrink-0">({pct}%)</span></div>;
        })}
      </div>
    </div>
  );

  // Velocidades de referencia (fijas, informativas) — tomadas de la guía de planes vigente.
  // No están asociadas a una venta individual; representan el rango de Mbps disponible por categoría.
  const PLANES_CAT = planesPorCategoria || {};
  const FILAS_PLANES = [
    { key: 'hogar',        label: 'HOGAR',         velocidad: '400 - 2000 Mbps' },
    { key: 'pymes',        label: 'PYMES',         velocidad: '600 - 2000 Mbps' },
    { key: 'profesional',  label: 'PROFESIONAL / PRO', velocidad: 'SEGÚN PLAN' },
    { key: 'adulto_mayor', label: 'ADULTO MAYOR',  velocidad: '400 - 2000 Mbps' },
    { key: 'gamer',        label: 'GAMER',          velocidad: 'SEGÚN PLAN' },
    { key: 'servicios_adicionales', label: 'SERVICIOS ADICIONALES', velocidad: 'NO APLICA' },
  ];
  const TOT_PLANES = FILAS_PLANES.filter(f => f.key !== 'servicios_adicionales').reduce((a, f) => ({
    ing: a.ing + Number(PLANES_CAT[f.key]?.ingresados || 0),
    act: a.act + Number(PLANES_CAT[f.key]?.activos || 0),
  }), { ing: 0, act: 0 });

  const TablaPlanesPorCategoria = () => (
    <table className="w-full text-left border-collapse">
      <thead>
        <tr className="border-b border-stone-200">
          <th className="py-2 px-2 text-[8px] font-black text-stone-400 uppercase tracking-widest">PLAN</th>
          <th className="py-2 px-2 text-[8px] font-black text-stone-400 uppercase tracking-widest">VELOCIDAD REF.</th>
          <th className="py-2 px-2 text-[8px] font-black text-stone-400 uppercase tracking-widest text-right">INGRESADOS</th>
          <th className="py-2 px-2 text-[8px] font-black text-stone-400 uppercase tracking-widest text-right">ACTIVOS</th>
        </tr>
      </thead>
      <tbody>
        {FILAS_PLANES.map((fila) => {
          const d = PLANES_CAT[fila.key] || { ingresados: 0, activos: 0 };
          return (
            <tr key={fila.key} className="border-b border-stone-100 last:border-0">
              <td className="py-2.5 px-2 text-[10px] font-black text-slate-700 uppercase">{fila.label}</td>
              <td className="py-2.5 px-2 text-[9px] font-bold text-stone-400">{fila.velocidad}</td>
              <td className="py-2.5 px-2 text-[11px] font-black text-amber-600 text-right">{d.ingresados} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.ingresados, TOT_PLANES.ing)})</span></td>
              <td className="py-2.5 px-2 text-[11px] font-black text-emerald-600 text-right">{d.activos} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.activos, TOT_PLANES.act)})</span></td>
            </tr>
          );
        })}
  <tr className="border-t-2 border-slate-300 bg-slate-50">
          <td className="py-2.5 px-2 text-[10px] font-black text-slate-800 uppercase">TOTAL PLANES</td>
          <td className="py-2.5 px-2 text-[9px] font-bold text-slate-400">SIN SERV. ADICIONALES</td>
          <td className="py-2.5 px-2 text-[11px] font-black text-slate-800 text-right">{TOT_PLANES.ing} <span className="text-[9px] font-bold text-slate-400">(100%)</span></td>
          <td className="py-2.5 px-2 text-[11px] font-black text-slate-800 text-right">{TOT_PLANES.act} <span className="text-[9px] font-bold text-slate-400">(100%)</span></td>
        </tr>
      </tbody>
    </table>
  );

  return (
    <div className="animate-in slide-in-from-right-5 duration-500 space-y-6">
      <div className="bg-amber-600 text-white p-5 rounded-2xl flex justify-between items-center shadow-xl border-b-4 border-amber-700">
        <div>
          <h2 className="text-lg font-black italic tracking-tighter flex items-center gap-2 uppercase"><Telescope size={20} strokeWidth={2.2} /> REPORTE 180° — VISIÓN ANALÍTICA</h2>
          <p className="text-[9px] font-bold text-amber-300 tracking-[0.2em] uppercase">
            KPIs · EMBUDOS · PLANES · MAPA DE CALOR
            <span className="ml-3 bg-amber-900/60 px-2 py-0.5 rounded-full text-amber-200 not-italic">
              {calcularDiasFiltro(filtros.fechaDesde, filtros.fechaHasta)} DÍA(S) DE {diasDelMes(filtros.fechaDesde)}
            </span>
          </p>
        </div>
        {/* El botón "Aplicar" de esta franja se quitó: duplicaba "Aplicar filtros" del panel. */}
      </div>

      <div className="relative z-30 bg-slate-50 rounded-2xl shadow-sm overflow-visible border border-slate-200">
        <div className="p-5 grid grid-cols-1 md:grid-cols-4 lg:grid-cols-8 gap-4 items-end">
          <div className="lg:col-span-2 flex flex-col gap-2">
            <label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">PERÍODO</label>
            <div className="flex bg-white border border-slate-300 rounded-2xl p-1.5 shadow-inner">
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaDesde} onChange={e => updateFiltro180('fechaDesde', e.target.value)} />
              <div className="text-slate-400 px-2 font-black self-center">-</div>
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaHasta} onChange={e => updateFiltro180('fechaHasta', e.target.value)} />
            </div>
          </div>
          <div className="lg:col-span-2 flex flex-col gap-2">
            <label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase" title="Filtro opcional e independiente. Vacío = no afecta nada.">F. ACTIVACIÓN (OPC.)</label>
            <div className="flex bg-white border border-slate-300 rounded-2xl p-1.5 shadow-inner">
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaActivacionDesde || ''} onChange={e => updateFiltro180('fechaActivacionDesde', e.target.value)} />
              <div className="text-slate-400 px-2 font-black self-center">-</div>
              <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                value={filtros.fechaActivacionHasta || ''} onChange={e => updateFiltro180('fechaActivacionHasta', e.target.value)} />
            </div>
          </div>
          <div className="lg:col-span-2 flex flex-col gap-2 min-w-0"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">ASESOR</label>
            {/* Lista larga: se escribe para buscar (sin tildes ni mayúsculas) */}
            <SelectorBuscable valor={filtros.asesor} opciones={nombresAsesores} textoTodos="TODOS"
              onCambiar={(v) => updateFiltro180('asesor', v)}
              className="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 outline-none focus:border-amber-500 transition-colors uppercase" />
          </div>
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">SUPERVISOR</label>
            <select className={selectCls} value={filtros.supervisor} onChange={e => updateFiltro180('supervisor', e.target.value)}>
              <option value="">TODOS</option>
              {nombresSupervisores.map((s) => (
                <option key={s.nombre_grupo} value={s.nombre_grupo}>{s.nombre_grupo}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">ETAPA CRM</label>
            <select className={selectCls} value={filtros.etapaCRM} onChange={e => updateFiltro180('etapaCRM', e.target.value)}>
              <option value="">TODAS</option>
              {(etapasCRM || []).map((etapa, i) => <option key={i} value={etapa}>{etapa}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">NETLIFE</label>
            <select className={selectCls} value={filtros.estadoNetlife} onChange={e => updateFiltro180('estadoNetlife', e.target.value)}>
              <option value="">TODOS</option><option value="ACTIVO">ACTIVO</option><option value="RECHAZADO">RECHAZADO</option>
            </select>
          </div>
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">ETAPA JOT</label>
            <select className={selectCls} value={filtros.etapaJotform} onChange={e => updateFiltro180('etapaJotform', e.target.value)}>
              <option value="">TODAS</option>
              {(ETAPAS_JOTFORM || []).map((etapa, i) => <option key={i} value={etapa}>{etapa}</option>)}
            </select>
          </div>
          <button onClick={() => onFetch(filtros)} className="bg-amber-600 hover:bg-amber-500 text-white h-[42px] rounded-xl text-[10px] font-black shadow-lg transition-all active:scale-95 uppercase">APLICAR FILTROS</button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
        {/* Estilo semáforo (2026-12-18): número negro y color según la meta.
            Las metas de cantidad ya vienen prorrateadas al período (metaDinamica). */}
        <KpiCard180 estilo="semaforo" Icono={Inbox}       index={0} variant="stone" label="VENTAS INGRESOS JOT" meta={METAS.ingresos_jot}     real={kpis.ingresos_jot}             tipo="numero"     rotuloMeta="META A LA FECHA" notaMeta={`Mes: ${Number(METAS_BASE.ingresos_jot).toLocaleString()}`} />
        <KpiCard180 estilo="semaforo" Icono={CircleCheck} index={1} variant="stone" label="VENTAS ACTIVAS"       meta={METAS.ventas_activas}   real={kpis.ventas_activas}           tipo="numero"     rotuloMeta="META A LA FECHA" notaMeta={`Mes: ${Number(METAS_BASE.ventas_activas).toLocaleString()}`} />
        <KpiCard180 estilo="semaforo" Icono={Wrench}      index={5} variant="stone" label="VENTA SERVICIO"       meta={METAS.ventas_servicio}  real={kpis.ventas_servicio}          tipo="numero" />
        <KpiCard180 estilo="semaforo" Icono={Trash2}      index={2} variant="stone" label="DESCARTE"             meta={METAS.pct_descarte}     real={Number(kpis.pct_descarte)}     tipo="porcentaje" invertido={true} rotuloMeta="TOPE" />
        <KpiCard180 estilo="semaforo" Icono={Target}      index={3} variant="stone" label="EFECTIVIDAD"          meta={METAS.pct_efectividad}  real={Number(kpis.pct_efectividad)}  tipo="porcentaje" />
        <KpiCard180 estilo="semaforo" Icono={Users}       index={4} variant="stone" label="TERCERA EDAD"         meta={METAS.pct_tercera_edad} real={Number(kpis.pct_tercera_edad)} tipo="porcentaje" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <ExpandableChart title={`EMBUDO CRM — ETAPAS DE NEGOCIACIÓN — TOTAL: ${totalBaseEmbudoCRM}`} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={620}>
          <h3 className="text-[10px] font-black text-slate-800 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
            <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
            EMBUDO CRM — ETAPAS DE NEGOCIACIÓN
            <span className="ml-2 bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full text-[8px] font-black not-italic">TOTAL: {totalBaseEmbudoCRM}</span>
          </h3>
          <ChartArea h={340}><GraficoEmbudoCRM /></ChartArea>
        </ExpandableChart>

        <ExpandableChart title={`EMBUDO JOTFORM — ESTADOS NETLIFE — TOTAL: ${totalBaseEmbudoJOT}`} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={620}>
          <h3 className="text-[10px] font-black text-slate-800 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
            <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
            EMBUDO JOTFORM — ESTADOS NETLIFE
            <span className="ml-2 bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full text-[8px] font-black not-italic">TOTAL: {totalBaseEmbudoJOT}</span>
          </h3>
          <ChartArea h={340}><GraficoEmbudoJOT /></ChartArea>
        </ExpandableChart>

        <ExpandableChart title="PLANES POR CATEGORÍA — VELSA" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={620}>
          <h3 className="text-[10px] font-black text-slate-800 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
            <span className="w-2 h-2 bg-orange-500 rounded-full"></span>
            PLANES POR CATEGORÍA — INGRESADOS / ACTIVOS
          </h3>
          <p className="text-[8px] font-bold text-stone-400 mb-2 uppercase">VELOCIDAD = RANGO DE REFERENCIA FIJO POR CATEGORÍA, NO POR VENTA INDIVIDUAL. % = PARTICIPACIÓN SOBRE EL TOTAL DE PLANES (SERV. ADICIONALES SOBRE EL MISMO TOTAL).</p>
          <TablaPlanesPorCategoria />
        </ExpandableChart>
      </div>

      {/* Mapa de calor (2026-12-18): cerrado por defecto, se consulta solo al abrirlo. */}
      <MapaCalor180 filtrosAplicados={filtrosAplicados} />

    </div>
  );
}
// KpiCard180, KpiMini → importados desde components/kpi

function HorizontalTable({ title, data, hasScroll, isAsesor = false }) {
  const safeData = data || [];
  const n = safeData.length || 1;

  const descargarExcel = () => {
    if (!safeData.length) return;
    const ws = XLSX.utils.json_to_sheet(safeData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Datos');
    XLSX.writeFile(wb, `${title.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const totals = {
    real_mes:               safeData.reduce((a, r) => a + Number(r.real_mes || 0), 0),
    backlog:                safeData.reduce((a, r) => a + Number(r.backlog || 0), 0),
    total_activas_calculada:safeData.reduce((a, r) => a + Number(r.total_activas_calculada || 0), 0),
    gestionables:           safeData.reduce((a, r) => a + Number(r.gestionables || 0), 0),
    ventas_crm:             safeData.reduce((a, r) => a + Number(r.ventas_crm || 0), 0),
    ingresos_reales:        safeData.reduce((a, r) => a + Number(r.ingresos_reales || 0), 0),
    ventas_dia_form:        safeData.reduce((a, r) => a + Number(r.ventas_dia_form || 0), 0),
    venta_seguimiento:      safeData.reduce((a, r) => a + Number(r.venta_seguimiento || 0), 0),
    regularizacion:         safeData.reduce((a, r) => a + Number(r.regularizacion || 0), 0),
    efectividad_real:       calcularStatsIndicadores({ asesores: safeData }).efectividad,
    descarte:               (safeData.reduce((a, r) => a + Number(r.descarte || 0), 0) / n).toFixed(1),
    tasa_instalacion:       (safeData.reduce((a, r) => a + Number(r.tasa_instalacion || 0), 0) / n).toFixed(1),
    eficiencia:             calcularStatsIndicadores({ asesores: safeData }).efectividad,
  };
  const totalTarjetaCredito = safeData.reduce((a, r) => a + Number(r.tarjeta_credito || 0), 0);
  const totalTerceraEdad    = safeData.reduce((a, r) => a + Number(r.tercera_edad || 0), 0);
  const tarjetaPct     = totals.ingresos_reales > 0 ? ((totalTarjetaCredito / totals.ingresos_reales) * 100).toFixed(1) : '0.0';
  const terceraEdadPct = totals.real_mes > 0 ? ((totalTerceraEdad / totals.real_mes) * 100).toFixed(1) : '0.0';

  const tdD  = "text-center px-3 py-2 border-r border-stone-100 w-16 whitespace-nowrap";
  const tdDB = "text-center px-3 py-2 border-r border-stone-400 w-16 whitespace-nowrap font-black";
  const thD  = "px-3 py-2 border-r border-stone-100 w-16 text-center whitespace-nowrap";
  const thDB = "px-3 py-2 border-r border-stone-400 w-16 text-center whitespace-nowrap";
  const NW   = 130;

  const renderRows = () => {
    if (!isAsesor) return safeData.map((row, i) => renderDataRow(row, i));
    const grupos = {};
    safeData.forEach(row => {
      const sup = row.sup_nombre || 'SIN SUPERVISOR';
      if (!grupos[sup]) grupos[sup] = [];
      grupos[sup].push(row);
    });
    let globalIdx = 0;
    return Object.keys(grupos).sort().flatMap(sup => {
      const rows = grupos[sup];
      const supTotal = {
        ventas_crm: rows.reduce((a, r) => a + Number(r.ventas_crm || 0), 0),
        ingresos_reales: rows.reduce((a, r) => a + Number(r.ingresos_reales || 0), 0),
        ventas_dia_form: rows.reduce((a, r) => a + Number(r.ventas_dia_form || 0), 0),
        venta_seguimiento: rows.reduce((a, r) => a + Number(r.venta_seguimiento || 0), 0),
        gestionables: rows.reduce((a, r) => a + Number(r.gestionables || 0), 0),
      };
      const headerRow = (
        <tr key={`sup-${sup}`} className="bg-orange-900/90 text-white text-[8px] font-black border-b border-orange-700">
          <td className="px-2 py-1 border-r border-orange-700 sticky left-0 bg-orange-900 z-10 whitespace-nowrap"
            style={{ width: NW, minWidth: NW, maxWidth: NW }}>
            👥 {sup}
          </td>
          <td className="text-center border-r border-orange-700 px-2 text-orange-200" colSpan={5}>
            Gest: {supTotal.gestionables}
          </td>
          <td className="text-center border-r border-orange-700 px-2">{supTotal.ventas_crm}</td>
          <td className="text-center border-r border-orange-700 px-2">{supTotal.ingresos_reales}</td>
          <td className="text-center border-r border-orange-700 px-2 text-orange-300 font-black">{supTotal.ventas_dia_form}</td>
          <td className="text-center border-r border-orange-700 px-2 text-yellow-300">{supTotal.venta_seguimiento}</td>
          <td colSpan={6} className="px-2 text-orange-300">{rows.length} asesor{rows.length !== 1 ? 'es' : ''}</td>
        </tr>
      );
      const dataRows = rows.map((row) => renderDataRow(row, globalIdx++, true));
      return [headerRow, ...dataRows];
    });
  };

  const renderDataRow = (row, i, indented = false) => (
    <tr key={i} className={`border-b border-stone-200 hover:bg-orange-50/40 transition-colors text-[8px] ${i % 2 === 0 ? 'bg-white' : 'bg-stone-50/50'}`}>
      <td className="px-2 py-1.5 border-r border-stone-300 sticky left-0 font-black text-stone-800 whitespace-nowrap truncate"
        style={{ background: i % 2 === 0 ? 'white' : '#fafaf9', width: NW, minWidth: NW, maxWidth: NW, paddingLeft: indented ? 20 : 8 }}>
        {indented && <span className="text-stone-400 mr-1">↳</span>}{row.nombre_grupo}
      </td>
      <td className={tdD}>{row.real_mes || '—'}</td>
      <td className={tdD}>{row.backlog ?? '—'}</td>
      <td className={`${tdD} bg-stone-50 font-black`}>{row.total_activas_calculada || '—'}</td>
      <td className={`${tdDB} text-stone-400`}>—</td>
      <td className={tdDB}>{row.gestionables || '—'}</td>
      <td className={tdD}>{row.ventas_crm || '—'}</td>
      <td className={`${tdDB} font-black text-orange-700`}>{row.ingresos_reales || '—'}</td>
      <td className="text-center px-3 py-2 border-r border-orange-300 w-16 whitespace-nowrap font-black text-orange-600 bg-orange-50">
        {row.ventas_dia_form > 0 ? row.ventas_dia_form : '—'}
      </td>
      <td className={`text-center px-3 py-2 border-r border-stone-400 w-16 whitespace-nowrap font-black ${Number(row.venta_seguimiento) > 0 ? 'text-amber-700 bg-amber-50' : 'text-stone-400'}`}>
        {row.venta_seguimiento > 0 ? row.venta_seguimiento : '—'}
      </td>
      <td className={tdDB}>{row.efectividad_real != null ? `${Number(row.efectividad_real).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.descarte != null ? `${Number(row.descarte).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.tasa_instalacion != null ? `${Number(row.tasa_instalacion).toFixed(1)}%` : '—'}</td>
      <td className={`${tdDB} bg-stone-50`}>{row.eficiencia != null ? `${Number(row.eficiencia).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.tarjeta_credito && row.ingresos_reales ? `${((Number(row.tarjeta_credito)/Number(row.ingresos_reales))*100).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.tercera_edad && row.real_mes ? `${((Number(row.tercera_edad)/Number(row.real_mes))*100).toFixed(1)}%` : '—'}</td>
      <td className="text-center px-3 py-2 w-16 whitespace-nowrap">{row.regularizacion || '—'}</td>
    </tr>
  );

  return (
    <div className="bg-white border border-stone-300 shadow-2xl rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex justify-between items-center">
        <h2 className="text-[10px] font-black uppercase italic tracking-[0.2em] text-slate-800 flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-orange-500 inline-block"></span>
          {title} <span className="text-slate-500 font-mono normal-case">({safeData.length} registros)</span>
        </h2>
        <button onClick={descargarExcel} className="text-[9px] bg-orange-600 hover:bg-orange-500 px-4 py-1.5 rounded-full font-black transition-all flex items-center gap-2 text-white uppercase">⬇️ EXCEL</button>
      </div>
      <div className={`overflow-auto ${hasScroll ? 'max-h-[420px]' : ''}`}>
        <table className="text-[9px] border-collapse uppercase" style={{ minWidth: '100%', tableLayout: 'auto' }}>
          <thead>
            <tr className="bg-stone-200 border-b border-stone-400 font-black text-[8px]">
              <th className="p-2 border-r border-stone-400 sticky left-0 bg-stone-200 z-10 text-left whitespace-nowrap" style={{ width: NW, minWidth: NW, maxWidth: NW }}>ENTIDAD</th>
              <th colSpan="4" className="border-r border-stone-400 text-center bg-stone-100 py-1">PRES. VENTAS ACTIVAS</th>
              <th className="border-r border-stone-400 text-center px-3">GEST.</th>
              <th colSpan="4" className="border-r border-stone-400 text-center bg-orange-50 py-1 text-orange-800">VENTAS SUBIDAS</th>
              <th className="border-r border-stone-400 text-center px-3">EFECT. %</th>
              <th className="border-r border-stone-400 text-center px-3">DESC. %</th>
              <th className="border-r border-stone-400 text-center px-3">INST. %</th>
              <th className="border-r border-stone-400 text-center px-3 bg-stone-50">EFIC. %</th>
              <th className="border-r border-stone-400 text-center px-3">TJC. %</th>
              <th className="border-r border-stone-400 text-center px-3">3ED. %</th>
              <th className="text-center px-3">REGU.</th>
            </tr>
            <tr className="bg-white border-b border-stone-400 text-[8px] text-stone-500 font-black">
              <th className="p-2 border-r border-stone-400 sticky left-0 bg-white z-10 text-left" style={{ width: NW, minWidth: NW, maxWidth: NW }}>NOMBRE</th>
              <th className={thD}>REAL</th><th className={thD}>BACK</th>
              <th className="px-3 py-2 border-r border-stone-100 w-16 text-center bg-stone-50 font-bold whitespace-nowrap">TOT</th>
              <th className={thDB}>CREC</th><th className={thDB}>TOT</th>
              <th className={thD}>CRM</th>
              <th className={thDB}>JOTF</th>
              <th className="px-3 py-2 border-r border-orange-300 w-16 text-center bg-orange-50 font-black whitespace-nowrap text-orange-700">DÍA</th>
              <th className="px-3 py-2 border-r border-stone-400 w-16 text-center bg-amber-50 font-black whitespace-nowrap text-amber-700">SEGUIM.</th>
              <th className={thDB}>REAL</th><th className={thDB}>REAL</th><th className={thDB}>REAL</th>
              <th className="px-3 py-2 border-r border-stone-400 w-16 text-center bg-stone-50 font-bold whitespace-nowrap">REAL</th>
              <th className={thDB}>REAL</th><th className={thDB}>REAL</th>
              <th className="px-3 py-2 w-16 text-center whitespace-nowrap">REAL</th>
            </tr>
            <tr className="bg-slate-200 text-slate-800 text-[8px] font-black border-b-2 border-slate-400">
              <td className="px-2 py-1.5 border-r border-slate-400 sticky left-0 bg-slate-200 z-10 whitespace-nowrap" style={{ width: NW, minWidth: NW, maxWidth: NW }}>▶ TOTAL</td>
              <td className="text-center border-r border-stone-700 px-3 py-1.5">{totals.real_mes}</td>
              <td className="text-center border-r border-stone-700 px-3">{totals.backlog}</td>
              <td className="text-center border-r border-stone-700 px-3 bg-stone-700 text-white">{totals.total_activas_calculada}</td>
              <td className="text-center border-r border-stone-600 px-3 text-stone-400">—</td>
              <td className="text-center border-r border-stone-600 px-3">{totals.gestionables}</td>
              <td className="text-center border-r border-stone-700 px-3">{totals.ventas_crm}</td>
              <td className="text-center border-r border-stone-600 px-3 font-black">{totals.ingresos_reales}</td>
              <td className="text-center border-r border-orange-300 px-3 font-black text-orange-700 bg-orange-50">{totals.ventas_dia_form}</td>
              <td className="text-center border-r border-stone-600 px-3 font-black text-amber-700 bg-amber-50">{totals.venta_seguimiento}</td>
              <td className="text-center border-r border-stone-600 px-3">{totals.efectividad_real}%</td>
              <td className="text-center border-r border-stone-600 px-3">{totals.descarte}%</td>
              <td className="text-center border-r border-stone-600 px-3">{totals.tasa_instalacion}%</td>
              <td className="text-center border-r border-stone-400 px-3 bg-stone-50">{totals.eficiencia}%</td>
              <td className="text-center border-r border-stone-600 px-3">{tarjetaPct}%</td>
              <td className="text-center border-r border-stone-600 px-3">{terceraEdadPct}%</td>
              <td className="text-center px-3">{totals.regularizacion}</td>
            </tr>
          </thead>
          <tbody>
            {renderRows()}
          </tbody>
        </table>
      </div>
    </div>
  );
}
