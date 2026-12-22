import { ORIGENES_INICIALES_NOVONET } from '../utils/origenesNovonet';
import { useEffect, useState, useMemo, useCallback, useRef, useContext, createContext } from "react";
import * as XLSX from 'xlsx';
import { KpiCard180, KpiMini } from "../components/kpi";
import TablaKpiComercial from "../components/TablaKpiComercial";
import EfectividadDiaria from "../components/EfectividadDiaria";
import { useCargaDiferida, EstilosCarga, BarraCarga } from "../components/FeedbackCarga";
import { fetchConSesion } from "../utils/sesion";
import { registrarFiltrosModulo, usarAuditoriaModulo } from '../utils/registrarAccesoModulo.js';
import TablaOrigenesEtapas from '../components/TablaOrigenesEtapas';
import SeccionPlegable from '../components/SeccionPlegable';
import SelectorBuscable from '../components/SelectorBuscable';
import MapaCalor180 from '../components/MapaCalor180';
import { Inbox, CircleCheck, Wrench, Trash2, Target, Users, Telescope, Loader2, AlertTriangle, RotateCw } from 'lucide-react';
import { TOOLTIPS_INDICADORES as TIP } from "../utils/indicadoresTooltips";
import { calcularStatsIndicadores } from "../utils/indicadoresStats";
import { ValorBarra } from "../utils/etiquetaBarra";
import { colorEtapaEmbudo } from "../utils/embudoColores";
import {
  BarChart, Bar, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell, ReferenceLine, LabelList, Legend
} from 'recharts';

// % de participación por categoría de plan (servicios adicionales no suman al total: son complementos)
const pctPlan = (n, total) => (total > 0 ? `${((Number(n || 0) / total) * 100).toFixed(1)}%` : '0.0%');

// Contexto para saber si un gráfico está en modo expandido (modal)
const ExpandedCtx = createContext({ isExpanded: false, modalHeight: 500 });

const formatFechaCorta = (fechaStr) => {
  if (!fechaStr) return fechaStr;
  // FIX: maneja tanto "2026-04-01T00:00:00.000Z" como "2026-04-01"
  const str = typeof fechaStr === 'string' ? fechaStr : String(fechaStr);
  const partes = str.split('T')[0].split('-');
  return partes[2] ? String(parseInt(partes[2], 10)) : str;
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

// ── DÍAS DE GESTIÓN OPERATIVA ────────────────────────────────────────────────
// El área comercial NO trabaja domingos. Las metas comerciales se reparten
// entre los días operativos del mes, no entre los días calendario.
// Agosto 2026: 31 días − 5 domingos = 26 días operativos.
//
// Se calcula por mes en vez de fijar 26, porque un mes con 4 domingos tiene
// 27 días operativos y fijar 26 inflaría la meta diaria.
// Devuelve 0 si el rango no tiene ningún día operativo (ej: filtrar un domingo
// suelto). En ese caso la meta es 0, que es lo correcto: ese día no se gestiona.
const diasOperativos = (fechaDesde, fechaHasta) => {
  if (!fechaDesde || !fechaHasta) return 26;
  const desde = new Date(fechaDesde + 'T00:00:00');
  const hasta = new Date(fechaHasta + 'T00:00:00');
  let n = 0;
  for (const d = new Date(desde); d <= hasta; d.setDate(d.getDate() + 1)) {
    if (d.getDay() !== 0) n++;   // 0 = domingo
  }
  return n;
};

// Aquí sí se fuerza mínimo 1: es el denominador y un mes siempre tiene
// días operativos. Evita división por cero.
const diasOperativosDelMes = (fechaDesde) => {
  if (!fechaDesde) return 26;
  const d       = new Date(fechaDesde + 'T00:00:00');
  const primero = new Date(d.getFullYear(), d.getMonth(), 1);
  const ultimo  = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  const iso     = (x) => x.toLocaleDateString('en-CA');
  return Math.max(1, diasOperativos(iso(primero), iso(ultimo)));
};

// Prorrateo de una meta MENSUAL sobre días operativos.
// NO se usa en las tarjetas (esas muestran la meta mensual constante).
// Queda disponible para el panel de Control Diario / Producción por día,
// donde sí se necesita la meta del día.
// Ej: meta 5247 en agosto → 5247/26 = 202 por día operativo.
const metaComercial = (metaMensual, fechaDesde, fechaHasta) => {
  if (!metaMensual) return 0;
  const dias  = diasOperativos(fechaDesde, fechaHasta);
  const total = diasOperativosDelMes(fechaDesde);
  return Math.round((metaMensual * dias) / total);
};

// ─────────────────────────────────────────────────────────────────────────────
// METAS COMERCIALES DEL MES — NOVONET
//
// Fuente: "INFORMACION COMERCIAL PARA ERP AGOSTO.xlsx", hoja METAS NOVONET,
//         fila TOTAL NOVONET (suma de los 30 asesores).
//
// IMPORTANTE: son metas MENSUALES CONSTANTES. NO se prorratean por fecha.
// La tarjeta muestra el mismo número sin importar el rango filtrado, tal como
// lo pidió gerencia.
//
// ⚠️ PARA ACTUALIZAR CADA MES: cambiar los valores de este bloque.
//    (Pendiente: moverlas a BD + pantalla de carga para no depender de deploy.)
// ─────────────────────────────────────────────────────────────────────────────
const METAS_COMERCIALES = {
  leadsTotales:      5247,
  gestionables:      2886,
  pctGestionables:  '55%',    // 2886 / 5247
  efectVsLeads:     '23%',
  efectVsGestion:   '50%',
  descarte:         '27%',
  ingresosCRM:       1443,
  ingresosCRMDia:      35,    // sin dato en la hoja: se mantiene el valor previo
  ingresosJotDia:      35,    // idem
  ingresosJotSeg:       0,    // idem
  ingresosTotJot:    1443,
  activasMes:        1156,    // sin dato en la hoja: se mantiene el valor previo
  activasBacklog:      70,    // idem
  activasTotal:      1226,
  tasaInstalacion:  '85%',
  tarjeta:          '35%',
  terceraEdad:      '15%',
  planesHasta600:   '15%',
};

// ======================================================
// TOOLTIP PERSONALIZADO — rico con % y valor absoluto
// ======================================================
const TooltipBarrasDia = ({ active, payload, label, metaDia = 65 }) => {
  if (!active || !payload?.length) return null;
  const real    = payload.find(p => p.dataKey === 'total')?.value || 0;
  const activos = payload.find(p => p.dataKey === 'activos')?.value || 0;
  const pctMeta = metaDia > 0 ? ((real / metaDia) * 100).toFixed(1) : 0;
  const cumple  = real >= metaDia;
  return (
    <div className="bg-slate-950 border border-slate-700 rounded-xl p-3 shadow-2xl text-[10px] min-w-[160px]">
      <p className="font-black text-white mb-2 uppercase tracking-widest border-b border-slate-700 pb-1">DÍA {label}</p>
      <div className="flex justify-between gap-4 mb-1">
        <span className="text-slate-400">INGRESOS JOT</span>
        <span className="font-black text-emerald-400">{real}</span>
      </div>
      <div className="flex justify-between gap-4 mb-1">
        <span className="text-slate-400">ACTIVOS</span>
        <span className="font-black text-blue-400">{activos}</span>
      </div>
      <div className="flex justify-between gap-4 mb-2">
        <span className="text-slate-400">META DÍA</span>
        <span className="font-black text-yellow-400">{metaDia}</span>
      </div>
      <div className={`flex justify-between gap-4 pt-1 border-t border-slate-700`}>
        <span className="text-slate-400">% CUMPLIMIENTO</span>
        <span className={`font-black ${cumple ? 'text-emerald-400' : 'text-red-400'}`}>
          {cumple ? '✓' : '✗'} {pctMeta}%
        </span>
      </div>
    </div>
  );
};

// ── Tooltip activaciones por día (j_fecha_activacion_netlife) ──────────────
const TooltipActivaciones = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const act = payload.find(p => p.dataKey === 'activaciones')?.value || 0;
  return (
    <div className="bg-slate-950 border border-violet-700 rounded-xl p-3 shadow-2xl text-[10px] min-w-[160px]">
      <p className="font-black text-white mb-2 uppercase tracking-widest border-b border-slate-700 pb-1">DÍA {label}</p>
      <div className="flex justify-between gap-4">
        <span className="text-slate-400">ACTIVACIONES NETLIFE</span>
        <span className="font-black text-violet-400">{act}</span>
      </div>
    </div>
  );
};

const TooltipAsesores = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  const gest = payload.find(p => p.dataKey === 'gestionables')?.value || 0;
  const ing  = payload.find(p => p.dataKey === 'ingresos')?.value || 0;
  const efect = gest > 0 ? ((ing / gest) * 100).toFixed(1) : 0;
  return (
    <div className="bg-slate-950 border border-slate-700 rounded-xl p-3 shadow-2xl text-[10px] min-w-[170px]">
      <p className="font-black text-white mb-2 uppercase tracking-widest border-b border-slate-700 pb-1 truncate">{label}</p>
      <div className="flex justify-between gap-4 mb-1">
        <span className="text-slate-400">GESTIONABLES</span>
        <span className="font-black text-violet-400">{gest}</span>
      </div>
      <div className="flex justify-between gap-4 mb-2">
        <span className="text-slate-400">INGRESOS HOY</span>
        <span className="font-black text-emerald-400">{ing}</span>
      </div>
      <div className="flex justify-between gap-4 pt-1 border-t border-slate-700">
        <span className="text-slate-400">EFECTIVIDAD</span>
        <span className={`font-black ${Number(efect) >= 30 ? 'text-emerald-400' : 'text-amber-400'}`}>{efect}%</span>
      </div>
    </div>
  );
};

const TooltipEmbudo = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const item = payload[0];
  // FIX: el payload de FunnelChart trae los datos del item directamente
  const nombre = item.payload?.etapa || item.payload?.name || item.name || '';
  const valor  = item.payload?.total ?? item.value ?? 0;
  return (
    <div className="bg-slate-950 border border-slate-700 rounded-xl p-3 shadow-2xl text-[10px] min-w-[150px]">
      <p className="font-black text-white mb-2 uppercase tracking-widest border-b border-slate-700 pb-1">{nombre}</p>
      <div className="flex justify-between gap-4">
        <span className="text-slate-400">TOTAL</span>
        <span className="font-black" style={{ color: item.fill }}>{valor}</span>
      </div>
    </div>
  );
};

// Tooltip del embudo por día (barra apilada): desglosa cada etapa presente
// ese día + el total (mismo total que muestra la etiqueta encima de la barra).
const TooltipEmbudoDia = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null;
  // Recharts incluye la serie auxiliar `_total` en el payload del tooltip
  // personalizado incluso con tooltipType="none". Esa serie ya es la suma de
  // las barras; contarla nuevamente duplicaba el TOTAL y dividía por dos todos
  // los porcentajes del día.
  const visibles = payload.filter((p) => {
    const nombre = String(p.name || '').trim().toUpperCase();
    const dataKey = typeof p.dataKey === 'string' ? p.dataKey.trim().toUpperCase() : '';
    const esTotalAuxiliar = nombre === '_TOTAL' || dataKey === '_TOTAL';
    return !esTotalAuxiliar && Number(p.value) > 0;
  });
  const total = visibles.reduce((s, p) => s + Number(p.value || 0), 0);
  return (
    <div className="bg-slate-950 border border-slate-700 rounded-xl p-3 shadow-2xl text-[10px] min-w-[320px] max-w-[min(420px,calc(100vw-32px))]">
      <p className="font-black text-white mb-2 uppercase tracking-widest border-b border-slate-700 pb-1">DÍA {label}</p>
      <div className="grid grid-cols-[minmax(0,1fr)_40px_48px] gap-3 mb-1 text-[9px] font-bold text-slate-500 uppercase">
        <span>Etapa</span><span className="text-right">Cant.</span><span className="text-right">% día</span>
      </div>
      {visibles.map((p, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_40px_48px] gap-3 items-start mb-1">
          <span className="text-slate-400 uppercase break-words">{p.name}</span>
          <span className="font-black text-right" style={{ color: p.fill || p.color }}>{p.value}</span>
          <span className="font-black text-right text-white">{((Number(p.value) / total) * 100).toFixed(1)}%</span>
        </div>
      ))}
      <div className="grid grid-cols-[minmax(0,1fr)_40px_48px] gap-3 pt-1 border-t border-slate-700">
        <span className="text-slate-400">TOTAL</span>
        <span className="font-black text-white text-right">{total}</span>
        <span className="font-black text-white text-right">100%</span>
      </div>
    </div>
  );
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={onClose}>
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-center px-6 py-4 border-b border-slate-200">
          <span className="text-[11px] font-black text-slate-800 uppercase tracking-widest italic">{title}</span>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 text-xl font-black transition-colors w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100">✕</button>
        </div>
        <div className="flex-1 p-6 overflow-auto flex flex-col" style={{ minHeight: 400 }}>
          {children}
        </div>
        <div className="px-6 py-3 border-t border-slate-800 text-center">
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
        <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-800/80 text-white text-[7px] font-black px-2 py-0.5 rounded-md pointer-events-none">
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

// ======================================================
// BARRA SEMÁFORO — color dinámico según cumplimiento
// ======================================================
const BarraSemaforo = (props) => {
  const { x, y, width, height, total, meta = 65 } = props;
  const cumple = Number(total) >= meta;
  const pct    = meta > 0 ? Math.min(Number(total) / meta, 1) : 0;
  const color  = cumple ? '#10b981' : pct >= 0.8 ? '#f59e0b' : '#ef4444';
  return <rect x={x} y={y} width={width} height={height} fill={color} rx={2} />;
};

/** Multi-select dropdown para Campaña/Origen */
function MultiSelectCanal({ value = [], onChange, options = [], accentColor = "blue", placeholder = "TODAS LAS CAMPAÑAS", searchable = false }) {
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
        <span className="truncate" title={value.length ? value.join(', ') : placeholder}>
          {value.length === 0 ? placeholder : value.length === 1 ? value[0] : `${value.length} SELECCIONADAS`}
        </span>
        <span className="text-slate-500 text-[8px] shrink-0">{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        // w-max: el desplegable se ensancha al contenido en vez de quedar atado
        // al ancho del botón. Así se leen completos los nombres largos de origen
        // tipo "BASE API 593963463480".
        <div className="absolute z-50 top-full left-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-xl max-h-72 overflow-y-auto min-w-full w-max max-w-[420px]">
          {searchable && (
            <div className="sticky top-0 bg-white z-20 p-2 border-b border-slate-100">
              <input
                autoFocus
                type="search"
                value={busqueda}
                onChange={e => setBusqueda(e.target.value)}
                placeholder="BUSCAR ASESOR..."
                className="w-full min-w-[220px] rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-[9px] font-bold text-slate-700 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
              />
            </div>
          )}
          {value.length > 0 && (
            <button onClick={() => onChange([])} className="w-full text-left px-3 py-2 text-[8px] font-black text-red-500 hover:bg-red-50 border-b border-slate-100 uppercase">
              ✕ Limpiar selección ({value.length})
            </button>
          )}
          {opcionesVisibles.map((opt, i) => (
            <label key={i} title={opt}
              className="flex items-start gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer text-[9px] font-bold text-slate-700 border-b border-slate-50 last:border-0">
              <input type="checkbox" checked={value.includes(opt)} onChange={() => toggle(opt)}
                className={`accent-${accentColor}-500 w-3 h-3 shrink-0 mt-[2px]`} />
              <span className="break-words leading-snug">{opt}</span>
            </label>
          ))}
          {opcionesVisibles.length === 0 && <div className="px-3 py-3 text-[9px] text-slate-400 uppercase">Sin coincidencias</div>}
        </div>
      )}
    </div>
  );
}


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

function DataVisor({ title, data = [], onDownload, color = "bg-slate-600", filtroBadge = null, extraAction = null }) {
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
        <button onClick={() => setOpen(o => !o)} className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest hover:opacity-80 transition-opacity">
          <span>{open ? '▼' : '▶'}</span>
          {title}
          {filtroBadge}
          <span className="bg-white/20 px-2 py-0.5 rounded-full text-[8px] ml-1">{data.length} REGISTROS</span>
        </button>
        <div className="flex items-center gap-2">
        {extraAction}
        {onDownload && (
          <button onClick={onDownload} className="bg-white/20 hover:bg-white/30 px-3 py-1 rounded-lg text-[9px] font-black uppercase transition-all border border-white/20">
            ↓ EXCEL
          </button>
        )}
        </div>
      </div>
      {open && (
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          {data.length === 0 ? (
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

export default function ReporteComercialCore({
  apiBase = '/api/indicadores',
  empresa = 'NOVONET',
} = {}) {
  usarAuditoriaModulo('INDICADORES', useEffect, empresa);
  const esPipelineWebhook = ['SEMILLERO', 'VENTAENLINEA'].includes(empresa.toUpperCase());
  const [tabActiva, setTabActiva]       = useState("GENERAL");
  const [loading, setLoading]           = useState(false);
  // Indicador de carga diferido: solo aparece si la consulta pasa de 250 ms.
  const cargandoVisible                 = useCargaDiferida(loading);
  const [refreshing, setRefreshing]     = useState(false);   // ← botón "Forzar Refresh"
  const [dashboardError, setDashboardError] = useState('');
  const [alertas, setAlertas]           = useState([]);
  const [diaFiltrado, setDiaFiltrado]   = useState(null);
  const [consultaMasterCRM, setConsultaMasterCRM] = useState({ abierta: false, loading: false, rows: [], error: '' });
  const puedeVerDetalleCRMMaster = useMemo(() => {
    try {
      const perfil = JSON.parse(localStorage.getItem('userProfile') || localStorage.getItem('user') || '{}');
      const usuario = String(perfil.usuario || perfil.username || '').trim().toLowerCase();
      const nombrePerfil = String(perfil.perfil || '').trim().toUpperCase();
      return usuario === 'jasimbana'
        || nombrePerfil === 'DATOS'
        || nombrePerfil === 'ADMIN'
        || /^ADMINISTRADOR(?:A)?(?:[ _-].*)?$/.test(nombrePerfil);
    } catch { return false; }
  }, []);
  const [data, setData]                 = useState({ supervisores: [], asesores: [], dataCRM: [], dataNetlife: [], estadosNetlife: [], graficoEmbudo: [], graficoEmbudoPorDia: [], graficoBarrasDia: [], graficoActivacionesDia: [], etapasCRM: [], etapasJotform: [], porcentajeTerceraEdad: 0, porcentajeTarjeta: 0 });
  const [monitoreoData, setMonitoreoData]     = useState({ supervisores: [], asesores: [] });
  const [reporte180Data, setReporte180Data]   = useState({ kpis: { ingresos_jot: 0, ventas_activas: 0, pct_descarte: 0, pct_efectividad: 0, pct_tercera_edad: 0 }, embudoCRM: [], embudoJotform: [], mapaCalor: [] });
  // Tablas KPI comerciales (estructura pedida por gerencia). Aisladas: si el
  // endpoint falla, las tablas salen vacías y el resto del dashboard sigue.
  const [kpiComercial, setKpiComercial] = useState({ supervisores: [], asesores: [], total: null });
  // Contador de la sección plegable "Leads por origen y etapa" (mismo criterio que agruparOrigenesEtapas).
  const numOrigenes = useMemo(
    () => new Set((data.origenesEtapasDia || []).map(f => f.origen || 'SIN ORIGEN')).size,
    [data.origenesEtapasDia]
  );
  // Monitoreo: SOLO lo creado hoy (Bitrix o Jotform), con meta diaria
  const [kpiDiario, setKpiDiario] = useState({ supervisores: [], asesores: [], total: null });
  const [filtros, setFiltros]           = useState({ fechaDesde: getPrimerDiaMesEcuador(), fechaHasta: getFechaHoyEcuador(), asesor: [], supervisor: "", estadoNetlife: "", estadoRegularizacion: "", etapaCRM: [], etapaJotform: "", canal: [], idBitrix: "", gestionables: "", fechaActivacionDesde: "", fechaActivacionHasta: "" });
  // filtrosAplicados = los que realmente usa la consulta; solo se actualizan al presionar "APLICAR FILTROS"
  const [filtrosAplicados, setFiltrosAplicados] = useState({ fechaDesde: getPrimerDiaMesEcuador(), fechaHasta: getFechaHoyEcuador(), asesor: [], supervisor: "", estadoNetlife: "", estadoRegularizacion: "", etapaCRM: [], etapaJotform: "", canal: [], idBitrix: "", gestionables: "", fechaActivacionDesde: "", fechaActivacionHasta: "" });
  const [filtros180, setFiltros180]     = useState({ fechaDesde: getPrimerDiaMesEcuador(), fechaHasta: getFechaHoyEcuador(), asesor: "", supervisor: "", estadoNetlife: "", estadoRegularizacion: "", etapaCRM: [], etapaJotform: "", fechaActivacionDesde: "", fechaActivacionHasta: "" });
  // Filtros del último "Aplicar" que llegó bien: el mapa de calor usa estos y no
  // los que el usuario está editando todavía (2026-12-18).
  const [filtrosAplicados180, setFiltrosAplicados180] = useState(filtros180);
  // Error del último intento del Reporte 180° (antes solo iba a la consola y la
  // pantalla se quedaba en 0, como si no hubiera datos).
  const [error180, setError180] = useState(null);

  // ── Filtros INDEPENDIENTES para el gráfico de activaciones por fecha de activación ──
  // No afectan ningún otro KPI ni el dashboard principal.
  const [filtroActiv, setFiltroActiv]           = useState({ desde: getFechaHoyEcuador(), hasta: getFechaHoyEcuador(), estado: '' });
  const [activacionesFiltradas, setActivacionesFiltradas] = useState(null); // null = usa datos del dashboard
  const [loadingActiv, setLoadingActiv]         = useState(false);

  // Ref para cancelar fetches anteriores (evita loading stuck y race conditions)
  const abortRef = useRef(null);

  // Semillero obtiene sus KPI del mismo resultado del dashboard (pipeline 41).
  // No usa /api/kpi-comercial porque ese endpoint pertenece exclusivamente a
  // las vistas comerciales de NOVONET y VELSA.
  const construirKpiPipeline = useCallback((resultado, filtrosActivos, metasVigentes = null) => {
    const porcentaje = (numerador, denominador) => denominador > 0
      ? Number(((numerador / denominador) * 100).toFixed(1))
      : 0;
    const normalizarNombre = (valor) => String(valor || '').trim().toUpperCase().replace(/\s+/g, ' ');
    const convertirMeta = (meta) => ({
      meta_leads_total: Number(meta?.leads_total || 0),
      meta_leads_gestion: Number(meta?.leads_gestion || 0),
      meta_ingresos_jot: Number(meta?.ingresos_jot || 0),
      meta_activas_totales: Number(meta?.activas_totales || 0),
      meta_pct_efect_leads: Number(meta?.pct_efect_leads || 0),
      meta_pct_efect_gestion: Number(meta?.pct_efect_gestion || 0),
      meta_pct_descarte: Number(meta?.pct_descarte || 0),
      meta_pct_tasa_activacion: Number(meta?.pct_tasa_activacion || 0),
      meta_pct_tarjeta: Number(meta?.pct_tarjeta || 0),
      meta_pct_tercera_edad: Number(meta?.pct_tercera_edad || 0),
      meta_pct_planes: Number(meta?.pct_planes_150_200 || 0),
    });
    const metasAsesor = new Map((metasVigentes?.asesores || []).map((m) => [normalizarNombre(m.asesor), m]));
    const metasSupervisor = new Map((metasVigentes?.supervisores || []).map((m) => [normalizarNombre(m.supervisor), m]));
    const completar = (fila, nombre, supervisor = empresa.toUpperCase(), meta = null) => {
      const leadsTotal = Number(fila.leads_totales || 0);
      const gestionables = Number(fila.gestionables || 0);
      const ingresosCrm = Number(fila.ventas_crm || 0);
      const ingresosJot = Number(fila.ingresos_reales || 0);
      const descarte = Number(fila.descarte_count || 0);
      const activasTotales = Number(fila.real_mes || fila.activas_totales || 0);
      const activaMes = Number(fila.activa_mes ?? activasTotales);
      return {
        ...convertirMeta(meta),
        nombre,
        supervisor: meta?.supervisor || supervisor,
        codigo_asesor: meta?.codigo_asesor || fila.codigo_asesor || null,
        leads_total: leadsTotal,
        leads_gestion: gestionables,
        ingresos_crm: ingresosCrm,
        ingresos_jot: ingresosJot,
        descarte_n: descarte,
        ingresos_jot_efectivo: Number(fila.ingresos_jot_efectivo || 0),
        ingresos_jot_acido: Number(fila.ingresos_jot_acido || 0),
        activas_totales: activasTotales,
        activa_mes: activaMes,
        activas_backlog: Math.max(0, activasTotales - activaMes),
        por_regularizar: Number(fila.por_regularizar || 0),
        tarjeta_credito: Number(fila.tarjeta_credito || 0),
        tercera_edad_n: Number(fila.tercera_edad_n || 0),
        planes_150_200_n: Number(fila.planes_150_200_n || 0),
        atc_n: Number(fila.atc_n || 0),
        fuera_cobertura_n: Number(fila.fuera_cobertura_n || 0),
        zona_peligrosa_n: Number(fila.zona_peligrosa_n || 0),
        pct_gestion_vs_total: porcentaje(gestionables, leadsTotal),
        pct_efect_vs_leads: porcentaje(ingresosJot, leadsTotal),
        pct_efect_vs_gestion: porcentaje(ingresosJot, gestionables),
        pct_efectividad_efectiva: porcentaje(Number(fila.ingresos_jot_efectivo || 0), gestionables),
        pct_efectividad_acida: porcentaje(Number(fila.ingresos_jot_acido || 0), gestionables),
        pct_descarte: porcentaje(descarte, gestionables),
        pct_tasa_activacion: porcentaje(activasTotales, ingresosJot),
        pct_tarjeta: porcentaje(Number(fila.tarjeta_credito || 0), ingresosJot),
        pct_tercera_edad: porcentaje(Number(fila.tercera_edad_n || 0), ingresosJot),
        pct_planes_150_200: porcentaje(Number(fila.planes_150_200_n || 0), ingresosJot),
        pct_atc: porcentaje(Number(fila.atc_n || 0), leadsTotal),
        pct_fuera_cobertura: porcentaje(Number(fila.fuera_cobertura_n || 0), leadsTotal),
        pct_zona_peligrosa: porcentaje(Number(fila.zona_peligrosa_n || 0), leadsTotal),
      };
    };

    const asesores = (resultado.asesores || []).map((fila) => {
      const nombre = fila.nombre_grupo || 'SIN RESPONSABLE';
      return completar(fila, nombre, fila.supervisor || 'SIN SUPERVISOR', metasAsesor.get(normalizarNombre(nombre)));
    });
    const filtrosDeDetalle = [
      'asesor', 'supervisor', 'estadoNetlife', 'etapaJotform',
      'estadoRegularizacion', 'etapaCRM', 'idBitrix', 'gestionables',
      'origen', 'canal', 'fechaActivacionDesde', 'fechaActivacionHasta',
    ];
    const incluirNominaCompleta = !filtrosDeDetalle.some((campo) => {
      const valor = filtrosActivos?.[campo];
      return Array.isArray(valor) ? valor.length > 0 : valor != null && String(valor).trim() !== '';
    });
    if (incluirNominaCompleta) {
      const presentes = new Set(asesores.map((fila) => normalizarNombre(fila.nombre)));
      for (const meta of metasVigentes?.asesores || []) {
        const clave = normalizarNombre(meta.asesor);
        if (!clave || presentes.has(clave)) continue;
        asesores.push(completar({}, meta.asesor, meta.supervisor || 'SIN SUPERVISOR', meta));
        presentes.add(clave);
      }
    }
    const supervisores = (resultado.supervisores || []).map((fila) => {
      const nombre = fila.nombre_grupo || 'SIN SUPERVISOR';
      return completar(fila, nombre, nombre, metasSupervisor.get(normalizarNombre(nombre)));
    });
    const totalBase = supervisores.reduce((total, fila) => ({
      leads_totales: total.leads_totales + fila.leads_total,
      gestionables: total.gestionables + fila.leads_gestion,
      ventas_crm: total.ventas_crm + fila.ingresos_crm,
      ingresos_reales: total.ingresos_reales + fila.ingresos_jot,
      ingresos_jot_efectivo: total.ingresos_jot_efectivo + fila.ingresos_jot_efectivo,
      ingresos_jot_acido: total.ingresos_jot_acido + fila.ingresos_jot_acido,
      real_mes: total.real_mes + fila.activas_totales,
      activa_mes: total.activa_mes + fila.activa_mes,
      por_regularizar: total.por_regularizar + fila.por_regularizar,
      tarjeta_credito: total.tarjeta_credito + Number(fila.tarjeta_credito || 0),
      tercera_edad_n: total.tercera_edad_n + Number(fila.tercera_edad_n || 0),
      planes_150_200_n: total.planes_150_200_n + Number(fila.planes_150_200_n || 0),
      descarte_count: total.descarte_count + fila.descarte_n,
      atc_n: total.atc_n + fila.atc_n,
      fuera_cobertura_n: total.fuera_cobertura_n + fila.fuera_cobertura_n,
      zona_peligrosa_n: total.zona_peligrosa_n + fila.zona_peligrosa_n,
    }), { leads_totales: 0, gestionables: 0, ventas_crm: 0, ingresos_reales: 0,
      ingresos_jot_efectivo: 0, ingresos_jot_acido: 0, real_mes: 0, activa_mes: 0,
      por_regularizar: 0, tarjeta_credito: 0, tercera_edad_n: 0, planes_150_200_n: 0,
      descarte_count: 0, atc_n: 0, fuera_cobertura_n: 0, zona_peligrosa_n: 0 });
    return {
      empresa: empresa.toUpperCase(),
      fechaDesde: filtrosActivos.fechaDesde,
      fechaHasta: filtrosActivos.fechaHasta,
      asesores,
      supervisores,
      total: asesores.length ? completar(totalBase, `TOTAL ${empresa.toUpperCase()}`, empresa.toUpperCase(), metasVigentes?.empresa) : null,
    };
  }, [empresa]);

  // Listas estables para los dropdowns — nunca se borran al filtrar
  const [allSupervisores, setAllSupervisores] = useState([]);
  const [allAsesores,     setAllAsesores]     = useState([]);

  const nombresAsesores = useMemo(
    () => [...allAsesores].sort((a, b) => (a.nombre_grupo > b.nombre_grupo ? 1 : -1)),
    [allAsesores]
  );

  const mostrarAlertas = (supervisores) => {
    const nuevasAlertas = [];
    const supEficienciaBaja = (supervisores || []).filter(s => Number(s.eficiencia) < 5);
    if (supEficienciaBaja.length > 0) nuevasAlertas.push({ id: 1, mensaje: `⚠️ ATENCIÓN: ${supEficienciaBaja.length} SUPERVISOR(ES) CON EFICIENCIA MENOR AL 5%`, color: "bg-red-600 border-red-400", duracion: 5000 });
    const supVentasBajas = (supervisores || []).filter(s => Number(s.ingresos_reales) < 2);
    if (supVentasBajas.length > 0) nuevasAlertas.push({ id: 2, mensaje: `📉 ${supVentasBajas.length} SUPERVISOR(ES) CON MENOS DE 2 VENTAS JOT: ${supVentasBajas.map(s => s.nombre_grupo).join(", ")}`, color: "bg-amber-600 border-amber-400", duracion: 7000 });
    if (nuevasAlertas.length > 0) { setAlertas(nuevasAlertas); nuevasAlertas.forEach(a => setTimeout(() => setAlertas(prev => prev.filter(x => x.id !== a.id)), a.duracion)); }
  };

  // Las otras pestañas se consultan cuando el usuario las abre.
  const fetchDashboard = async (filtrosOverride) => {
    // Cancela fetch anterior para evitar race conditions / loading stuck
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setDashboardError('');
    try {
      const filtrosActivos = filtrosOverride || filtrosAplicados;
      // Fire-and-forget: nunca retrasa la carga del dashboard
      if (!esPipelineWebhook) fetchKpiComercial(filtrosActivos);
      const p = new URLSearchParams(Object.fromEntries(
        Object.entries(filtrosActivos)
          .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
      ));
      // /dashboard exige JWT (verificarToken): tiene que ir con Bearer o el
      // backend responde 401 y el interceptor global cierra la sesión.
      const urlDashboard = `${import.meta.env.VITE_API_URL}${apiBase}/dashboard?${p}`;
      let result;
      let ultimoError;
      for (let intento = 0; intento < 2; intento += 1) {
        try {
          const res = await fetchConSesion(urlDashboard, { signal: ctrl.signal });
          const json = await res.json();
          if (!res.ok || !json.success) {
            const errorHttp = new Error(json.error || `Error HTTP ${res.status}`);
            errorHttp.status = res.status;
            throw errorHttp;
          }
          result = json;
          break;
        } catch (error) {
          if (error.name === 'AbortError') throw error;
          ultimoError = error;
          // Reintentar solo fallos transitorios. Un 4xx/500 determinístico
          // ejecutaba dos veces el dashboard pesado y agravaba la saturación.
          const esTransitorio = !error.status || [502, 503, 504].includes(error.status);
          if (intento === 0 && esTransitorio) await new Promise(resolve => setTimeout(resolve, 350));
          else break;
        }
      }
      if (!result) throw ultimoError || new Error('No se pudo cargar el dashboard');
      if (result.success) {
        setData({
          ...result,
          porcentajeTarjeta:     Number(result.porcentajeTarjeta ?? 0),
          porcentajeTerceraEdad: Number(result.porcentajeTerceraEdad ?? 0),
        });
        const asesorVacio = Array.isArray(filtrosActivos.asesor) ? filtrosActivos.asesor.length === 0 : !filtrosActivos.asesor;
        if (!filtrosActivos.supervisor && asesorVacio) {
          if (result.supervisores?.length) setAllSupervisores(result.supervisores);
          if (result.asesores?.length)     setAllAsesores(result.asesores);
        }
        mostrarAlertas(result.supervisores);

        if (esPipelineWebhook) {
          const fechaMeta = String(filtrosActivos.fechaDesde || getFechaHoyEcuador()).slice(0, 10);
          const [anioMeta, mesMeta] = fechaMeta.split('-').map(Number);
          let metasVigentes = null;
          try {
            const paramsMetas = new URLSearchParams({ empresa: empresa.toUpperCase(), anio: String(anioMeta), mes: String(mesMeta) });
            const respuestaMetas = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/metas-carga/vigentes?${paramsMetas}`, { signal: ctrl.signal });
            const jsonMetas = await respuestaMetas.json();
            if (jsonMetas.success) metasVigentes = jsonMetas.data;
          } catch (errorMetas) {
            if (errorMetas.name === 'AbortError') throw errorMetas;
            console.error('[METAS-PIPELINE]', errorMetas);
          }
          setKpiComercial(construirKpiPipeline(result, filtrosActivos, metasVigentes));
        }

      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.error("Error Dashboard:", e);
        setDashboardError(e.message || 'No se pudieron cargar los indicadores');
      }
    } finally { if (!ctrl.signal.aborted) setLoading(false); }
  };

  const fetchMonitoreo = async (filtrosOverride) => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const filtrosActivos = filtrosOverride || filtrosAplicados;
      const p = new URLSearchParams(
        Object.fromEntries(
          Object.entries({ asesor: filtrosActivos.asesor, supervisor: filtrosActivos.supervisor })
            .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
            .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
        )
      );
      const res    = await fetchConSesion(`${import.meta.env.VITE_API_URL}${apiBase}/monitoreo-diario?${p}`, { signal: ctrl.signal });
      const result = await res.json();
      if (result.success) setMonitoreoData(result);
    } catch (e) {
      if (e.name !== 'AbortError') console.error("Error Monitoreo:", e);
    } finally { if (!ctrl.signal.aborted) setLoading(false); }
  };

  const fetchReporte180 = async (filtrosOverride) => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError180(null);
    try {
      const filtrosActivos = filtrosOverride || filtros180;
      const p = new URLSearchParams(Object.fromEntries(
        Object.entries(filtrosActivos)
          .filter(([_, v]) => Array.isArray(v) ? v.length > 0 : v !== "")
          .map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])
      ));
      const res    = await fetchConSesion(`${import.meta.env.VITE_API_URL}${apiBase}/reporte180?${p}`, { signal: ctrl.signal });
      const result = await res.json();
      if (result.success) { setReporte180Data(result); setFiltrosAplicados180(filtrosActivos); }
      else setError180(result.error || `No se pudo cargar el reporte (código ${res.status}).`);
    } catch (e) {
      if (e.name !== 'AbortError') {
        console.error("Error Reporte180:", e);
        setError180('No se pudo conectar con el servidor. Revisa tu conexión y vuelve a intentarlo.');
      }
    } finally { if (!ctrl.signal.aborted) setLoading(false); }
  };

  // ── Fetch independiente para el gráfico de activaciones ────────────────────
  // Solo afecta al gráfico de activaciones; NO toca el dashboard principal.
  const fetchActivacionesFiltradas = async (f) => {
    setLoadingActiv(true);
    try {
      const p = new URLSearchParams();
      if (f.desde)  p.set('fechaDesde', f.desde);
      if (f.hasta)  p.set('fechaHasta', f.hasta);
      if (f.estado) p.set('estadoVenta', f.estado);
      const res    = await fetchConSesion(`${import.meta.env.VITE_API_URL}${apiBase}/activaciones-dia?${p}`);
      const result = await res.json();
      if (result.success) setActivacionesFiltradas(result.rows || []);
    } catch (e) { console.error('[ACTIV-FILTRO-NOVONET]', e); }
    finally { setLoadingActiv(false); }
  };

  // ── Fetch aislado de las tablas KPI comerciales ────────────────────────────
  const kpiRequestRef = useRef(0);
  const kpiAbortRef = useRef(null);
  useEffect(() => () => kpiAbortRef.current?.abort(), []);
  const fetchKpiComercial = useCallback(async (f) => {
    const requestId = ++kpiRequestRef.current;
    kpiAbortRef.current?.abort();
    const ctrl = new AbortController();
    kpiAbortRef.current = ctrl;
    setKpiComercial({ supervisores: [], asesores: [], total: null });
    try {
      const p = new URLSearchParams();
      Object.entries(f || {}).forEach(([key, value]) => {
        if (value !== '' && value != null) p.set(key, Array.isArray(value) ? value.join(',') : String(value));
      });
      // Este endpoint SI exige JWT (verificarToken + noAsesor), a diferencia
      // del resto de /api/indicadores. Sin este header devuelve 401.
      const res = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/kpi-comercial?${p}`, { signal: ctrl.signal });
      const r   = await res.json();
      if (requestId !== kpiRequestRef.current) return;
      if (r?.success) setKpiComercial(r.data);
      else setKpiComercial({ supervisores: [], asesores: [], total: null });
    } catch (e) {
      if (e.name === "AbortError") return;
      if (requestId !== kpiRequestRef.current) return;
      console.error('[KPI-COMERCIAL]', e);
      setKpiComercial({ supervisores: [], asesores: [], total: null });
    }
  }, []);

  // ── MONITOREO: solo lo creado HOY ──────────────────────────────────────────
  // Mismo endpoint, pero con el rango acotado al día de hoy en hora Ecuador.
  const fetchKpiDiario = useCallback(async () => {
    try {
      const hoy = getFechaHoyEcuador();
      const p = new URLSearchParams({ fechaDesde: hoy, fechaHasta: hoy });
      const res = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/kpi-comercial?${p}`);
      const r = await res.json();
      if (r?.success) setKpiDiario(r.data);
      else setKpiDiario({ supervisores: [], asesores: [], total: null });
    } catch (e) {
      console.error('[KPI-DIARIO]', e);
      setKpiDiario({ supervisores: [], asesores: [], total: null });
    }
  }, []);

  // updateFiltro solo actualiza el estado visual; la consulta se ejecuta al presionar "APLICAR FILTROS"
  const updateFiltro = (campo, valor) => {
    setFiltros(prev => ({ ...prev, [campo]: valor }));
  };

  // Click en tarjeta de JotForm: aplica el filtro inmediatamente (acción interactiva intencional)
  const handleClickTarjetaJotform = (estado) => {
    const nuevosFiltros = { ...filtros, etapaJotform: estado };
    setFiltros(nuevosFiltros);
    setFiltrosAplicados(nuevosFiltros);
    fetchDashboard(nuevosFiltros);
  };

  const handleClickBarra = (data) => {
    if (!data?.activePayload) return;
    const fecha = data?.activeLabel;
    setDiaFiltrado(prev => prev === fecha ? null : fecha);
  };

  // ─── Informe Gerencial 360° ────────────────────────────────────────────────
  const generarInforme360 = () => {
    const hoy = new Date();
    const DIAS  = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
    const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const diaActual   = DIAS[hoy.getDay()];
    const fechaStr    = `${hoy.getDate()} de ${MESES[hoy.getMonth()]} de ${hoy.getFullYear()}`;
    const horaStr     = hoy.toLocaleTimeString('es-EC',{hour:'2-digit',minute:'2-digit'});
    const esFinDeSemana = hoy.getDay()===0||hoy.getDay()===6;
    const esSabado      = hoy.getDay()===6;
    const manana        = new Date(hoy); manana.setDate(hoy.getDate()+1);
    const diaManana     = DIAS[manana.getDay()];
    const mananaEsFDS   = manana.getDay()===0||manana.getDay()===6;
    const mananaEsSabado= manana.getDay()===6;
    const esPrevioFDS   = hoy.getDay()===5;

    // ── Métricas de tiempo para proyección ───────────────────────────────────
    const horaActual = hoy.getHours()+hoy.getMinutes()/60;
    const INICIO=8, FIN=18;
    const pctDia  = Math.min(1,Math.max(0.05,(horaActual-INICIO)/(FIN-INICIO)));
    const META_DIA = 65;
    const factorFDS = esSabado?0.60:0.28;
    const factorHoy = esFinDeSemana?factorFDS:1.0;
    const factorManana = mananaEsFDS?(mananaEsSabado?0.60:0.28):1.0;
    const metaAjustadaHoy  = Math.round(META_DIA*factorHoy);
    const metaAHora        = Math.round(metaAjustadaHoy*pctDia);
    const proyeccionCierre = pctDia>0?Math.round(Number(stats.ingresosJotform||0)/pctDia):Number(stats.ingresosJotform||0);
    const proyeccionManana = Math.round(META_DIA*factorManana);

    // ── KPIs macro ───────────────────────────────────────────────────────────
    const totLeads     = Number(stats.leadsGestionables||0);
    const totGest      = Number(stats.gestionables||0);
    const totVentasCRM = Number(stats.ingresosCRM||0);
    const totJOT       = Number(stats.ingresosJotform||0);
    const totActivos   = Number(stats.activas||0);
    const totBacklog   = Number(stats.backlog||0);
    const pctEfect     = Number(stats.efectividad||0);
    const pctInst      = Number(stats.tasaInstalacion||0);
    const pctDesc      = Number(stats.descartePorc||0);
    const pctEfic      = Number(stats.efectividadActivasPauta||0);
    const pctTjt       = Number(stats.tarjetaCredito||0);
    const pct3ed       = Number(stats.terceraEdad||0);
    const totReg       = Number(stats.regularizar||0);
    const convCRM_JOT  = totVentasCRM>0?((totJOT/totVentasCRM)*100).toFixed(1):'—';
    const convLead_JOT = totLeads>0?((totJOT/totLeads)*100).toFixed(1):'—';
    const brechaJOT    = totJOT - metaAHora;
    const estadoDia    = brechaJOT>=0?'🟢 EN META':brechaJOT>=-8?'🟡 EN RIESGO':'🔴 BAJO META';
    const colorEstado  = brechaJOT>=0?'#059669':brechaJOT>=-8?'#d97706':'#dc2626';
    const bgEstado     = brechaJOT>=0?'#f0fdf4':brechaJOT>=-8?'#fffbeb':'#fef2f2';
    const borderEstado = brechaJOT>=0?'#10b981':brechaJOT>=-8?'#f59e0b':'#ef4444';

    const sf = (v,g,w)=>v>=g?'#059669':v>=w?'#d97706':'#dc2626';
    const f1 = v=>isNaN(Number(v))?'—':Number(v).toFixed(1);
    const f0 = v=>isNaN(Number(v))?'—':Number(v).toFixed(0);

    // ── Supervisores ─────────────────────────────────────────────────────────
    const sups = [...(data.supervisores||[])].filter(s=>s.nombre_grupo);
    const supsOrd = [...sups].sort((a,b)=>Number(b.ingresos_reales)-Number(a.ingresos_reales));
    const top3 = supsOrd.slice(0,3);
    const bot3 = [...supsOrd].reverse().slice(0,3).filter(s=>Number(s.ingresos_reales||0)<Number(supsOrd[0]?.ingresos_reales||99));

    // ── Asesores (top 25 por JOT) ────────────────────────────────────────────
    const asesoresPDF = [...(data.asesores||[])].filter(a=>a.nombre_grupo)
      .sort((a,b)=>Number(b.ingresos_reales)-Number(a.ingresos_reales)).slice(0,25);

    // ── Embudo CRM (top 8 etapas) ────────────────────────────────────────────
    const embudo = [...(data.graficoEmbudo||[])].sort((a,b)=>Number(b.total)-Number(a.total)).slice(0,8);
    const totEmbudo = embudo.reduce((s,e)=>s+Number(e.total||0),0)||1;

    // ── Estados JOT ──────────────────────────────────────────────────────────
    const estadosJOT = (data.estadosNetlife||[]).slice(0,6);
    const totEstJOT  = estadosJOT.reduce((s,e)=>s+Number(e.total||0),0)||1;

    // ── Plan de acción ───────────────────────────────────────────────────────
    const acciones = [];
    if(brechaJOT<-8)  acciones.push({i:'🔴',t:'Activar recuperación urgente',d:`Brecha de ${Math.abs(brechaJOT)} JOT vs meta horaria. Asignar leads sin gestión a equipo de refuerzo inmediatamente.`});
    if(pctEfect<30)   acciones.push({i:'🎯',t:'Efectividad crítica (<30%)',d:`Efectividad en ${f1(pctEfect)}%. Convocar sesión de roleplay con supervisores. Revisar script de cierre y objeciones frecuentes.`});
    else if(pctEfect<38) acciones.push({i:'⚠️',t:'Efectividad baja (<38%)',d:`Efectividad en ${f1(pctEfect)}%. Analizar leads no contactados y razones de descarte con supervisores.`});
    if(pctDesc>40)    acciones.push({i:'🔍',t:'Descarte elevado (>40%)',d:`Descarte en ${f1(pctDesc)}%. Ajustar segmentación de campaña y criterios de calificación de leads entrantes.`});
    if(pctInst<80)    acciones.push({i:'🔧',t:'Tasa instalación baja (<80%)',d:`Tasa en ${f1(pctInst)}%. Coordinar urgente con equipo técnico. Revisar agenda de instalaciones pendientes.`});
    if(totReg>5)      acciones.push({i:'📝',t:`${totReg} casos por regularizar`,d:`Priorizar resolución antes del mediodía. Asignar responsable por caso y dar seguimiento en el día.`});
    if(totBacklog>0)  acciones.push({i:'📦',t:`Backlog activo: ${totBacklog} instalaciones`,d:`Instalaciones pendientes de períodos anteriores. Coordinar con técnicos para cierre esta semana.`});
    if(top3[0])       acciones.push({i:'🏆',t:`Replicar metodología de ${top3[0].nombre_grupo}`,d:`Líder con ${Number(top3[0].ingresos_reales||0)} JOT y ${f1(top3[0].efectividad_real)}% efectividad. Organizar sesión de best-practice con el equipo completo.`});
    if(mananaEsFDS)   acciones.push({i:'📅',t:`${diaManana} es fin de semana`,d:`Meta ajustada a ${proyeccionManana} JOT. Activar solo equipo rotativo. Enviar resumen semanal a gerencia hoy antes del cierre.`});
    else if(esPrevioFDS) acciones.push({i:'📊',t:'Cierre semanal hoy',d:`Consolidar métricas CRM+JOT de la semana y enviar reporte a gerencia antes de las 17h. Revisar backlog para el lunes.`});
    else acciones.push({i:'📋',t:`Briefing ${diaManana} 07:45`,d:`Compartir focos del día con supervisores: meta ${proyeccionManana} JOT, asignaciones y leads prioritarios del día.`});
    if(acciones.length<4) acciones.push({i:'✅',t:'Operación estable',d:'Equipo en ritmo adecuado. Mantener cadencia de cierres y supervisar regularizaciones en curso.'});

    const estrategiaTop = (s,i) => {
      const ef=Number(s.efectividad_real||0), jot=Number(s.ingresos_reales||0);
      const inst=Number(s.tasa_instalacion||0), desc=Number(s.descarte||0);
      if(ef>=45) return `Efectividad ${f1(ef)}% — compartir script y proceso de calificación de leads con el equipo.`;
      if(inst>=90) return `Tasa instalación ${f1(inst)}% — excelente seguimiento técnico post-cierre. Documentar proceso.`;
      if(desc<=20) return `Descarte ${f1(desc)}% — alta calidad en contactabilidad. Revisar filtros para replicar en otros equipos.`;
      return `${jot} JOT con efectividad ${f1(ef)}% — replicar timing de contacto y metodología de seguimiento.`;
    };

    const colorEmb = ['#1d4ed8','#0891b2','#059669','#d97706','#dc2626','#7c3aed','#0369a1','#65a30d'];
    const colorJOT = {'ACTIVO':'#059669','PRESERVICIO':'#0891b2','PLANIIFICADO':'#2563eb','RECHAZADO':'#dc2626','DESISTE DEL SERVICIO':'#ef4444'};
    const getColorJOT = e => colorJOT[e]||'#64748b';

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/>
<title>Informe Gerencial 360° · NOVONET · ${fechaStr}</title>
<style>
@page{size:A4;margin:0mm 13mm 10mm;}
*{margin:0;padding:0;box-sizing:border-box;}
body{font-family:'Segoe UI',system-ui,Arial,sans-serif;font-size:8.5pt;color:#0f172a;background:#fff;}
.pb{page-break-before:always;}
.topbar{height:7px;background:linear-gradient(90deg,#1A3A6E 0%,#2563eb 50%,#38bdf8 100%);print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.hdr{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2.5px solid #1A3A6E;padding:8px 0 8px;margin-bottom:10px;}
.hdr-logo{display:flex;align-items:center;gap:9px;}
.hdr-badge{background:#1A3A6E;color:#fff;font-size:10pt;font-weight:900;padding:5px 11px;border-radius:5px;letter-spacing:1px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.hdr h1{font-size:12.5pt;font-weight:900;color:#1A3A6E;margin:0;}
.hdr p{font-size:6.8pt;color:#64748b;margin-top:2px;}
.hdr-r{text-align:right;font-size:6.8pt;color:#64748b;line-height:1.7;}
.hdr-r .dia{font-size:9pt;font-weight:900;color:#1A3A6E;}
.sec{font-size:7pt;font-weight:900;text-transform:uppercase;letter-spacing:.9px;color:#1A3A6E;border-left:3px solid #2563eb;padding:3px 8px;margin:10px 0 5px;background:#eef4fc;border-radius:0 4px 4px 0;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.sec.warn{color:#92400e;border-color:#f59e0b;background:#fffbeb;}
.sec.danger{color:#991b1b;border-color:#ef4444;background:#fef2f2;}
.sec.green{color:#065f46;border-color:#10b981;background:#ecfdf5;}
.banner{border-radius:7px;padding:7px 12px;margin-bottom:9px;display:flex;justify-content:space-between;align-items:center;gap:10px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.banner .est{font-size:11pt;font-weight:900;}
.banner .det{font-size:6.8pt;color:#334155;text-align:right;line-height:1.7;}
/* KPI grid 4 columns wide */
.kg4{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:9px;}
.kg6{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;margin-bottom:9px;}
.kc{border-radius:6px;padding:7px 5px;border-width:1px;border-style:solid;text-align:center;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.kc .lbl{font-size:5.3pt;color:#64748b;font-weight:700;text-transform:uppercase;margin-bottom:2px;letter-spacing:.3px;}
.kc .val{font-size:15pt;font-weight:900;line-height:1.1;}
.kc .sub{font-size:5.3pt;color:#94a3b8;margin-top:2px;}
/* Funnel */
.funnel{display:flex;flex-direction:column;gap:3px;margin-bottom:8px;}
.fstep{display:flex;align-items:center;gap:6px;}
.fbar-wrap{flex:1;background:#e2e8f0;border-radius:3px;height:16px;overflow:hidden;}
.fbar{height:100%;border-radius:3px;display:flex;align-items:center;justify-content:flex-end;padding-right:6px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
/* Tables */
table{width:100%;border-collapse:collapse;margin-bottom:8px;font-size:7pt;}
th{background:#1A3A6E;color:#fff;font-size:6pt;font-weight:700;padding:5px 3px;text-align:center;text-transform:uppercase;letter-spacing:.3px;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
td{padding:4px 3px;border-bottom:1px solid #dbe8f8;text-align:center;font-size:6.8pt;}
tr:nth-child(even) td{background:#f0f6ff;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.tdn{text-align:left;font-weight:700;color:#0f172a;padding-left:6px;font-size:6.8pt;}
.tot td{background:#1A3A6E!important;color:#fff;font-weight:900;font-size:6.5pt;}
/* Cards sup */
.pgrid2{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:9px;}
.pgrid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:7px;margin-bottom:9px;}
.pcard{border-radius:7px;padding:8px 10px;border-width:1px;border-style:solid;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.pcard .pname{font-size:8.5pt;font-weight:900;color:#0f172a;}
.pcard .pmeta{display:flex;gap:8px;margin-top:3px;font-size:6.5pt;color:#475569;flex-wrap:wrap;}
.pcard .ptip{margin-top:5px;font-size:6.5pt;color:#334155;background:#f0f6ff;border-radius:4px;padding:4px 7px;border-left:2px solid #2563eb;}
/* Acción */
.aitem{display:flex;gap:7px;padding:5px 6px;border-bottom:1px solid #e2e8f0;font-size:7.5pt;align-items:flex-start;border-radius:3px;margin-bottom:2px;}
.aitem .ai{min-width:18px;font-size:9pt;}
.aitem .at{font-weight:900;color:#1A3A6E;display:block;font-size:7pt;}
.aitem .ad{color:#475569;font-size:6.8pt;}
/* Proyección */
.pcrd{border-radius:8px;padding:9px 12px;border-width:1px;border-style:solid;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
.pcrd .pl{font-size:5.8pt;font-weight:900;text-transform:uppercase;margin-bottom:3px;letter-spacing:.4px;}
.pcrd .pv{font-size:20pt;font-weight:900;line-height:1.05;}
.pcrd .pd{font-size:6.2pt;margin-top:3px;color:#475569;line-height:1.5;}
/* Footer */
.ftr{margin-top:10px;padding-top:5px;border-top:2px solid #1A3A6E;font-size:6.3pt;color:#64748b;display:flex;justify-content:space-between;align-items:center;}
.ftr-logo{font-weight:900;color:#1A3A6E;letter-spacing:.5px;font-size:6.8pt;}
/* Pill badge */
.pill{display:inline-block;padding:1px 5px;border-radius:20px;font-size:5.5pt;font-weight:700;print-color-adjust:exact;-webkit-print-color-adjust:exact;}
</style></head><body>

<!-- ═══════════ PÁGINA 1 — DASHBOARD EJECUTIVO ═══════════ -->
<div class="topbar"></div>
<div class="hdr">
  <div class="hdr-logo">
    <span class="hdr-badge">NOVO ERP</span>
    <div><h1>INFORME GERENCIAL 360°</h1><p>Gestión Comercial · CRM + JOT · Novonet · Uso Confidencial</p></div>
  </div>
  <div class="hdr-r">
    <div class="dia">${diaActual.toUpperCase()}, ${fechaStr}</div>
    <div>Generado: ${horaStr} &nbsp;·&nbsp; Período: ${filtros.fechaDesde} → ${filtros.fechaHasta}</div>
    <div>Responsable: Gerencia Comercial &nbsp;·&nbsp; Clasificación: CONFIDENCIAL</div>
  </div>
</div>

<div class="banner" style="background:${bgEstado};border:1.5px solid ${borderEstado};">
  <div>
    <div class="est" style="color:${colorEstado}">${estadoDia}</div>
    <div style="font-size:6.5pt;color:#334155;margin-top:2px">${esFinDeSemana?`⚠️ ${diaActual} — meta ajustada al ${Math.round(factorHoy*100)}% por fin de semana`:'Jornada laboral en curso'}</div>
  </div>
  <div style="text-align:center">
    <div style="font-size:16pt;font-weight:900;color:${colorEstado}">${totJOT}</div>
    <div style="font-size:6pt;color:#475569;font-weight:700">INGRESOS JOT</div>
  </div>
  <div style="text-align:center">
    <div style="font-size:16pt;font-weight:900;color:#2563eb">${metaAHora}</div>
    <div style="font-size:6pt;color:#475569;font-weight:700">META A ${horaStr}</div>
  </div>
  <div style="text-align:center">
    <div style="font-size:16pt;font-weight:900;color:${brechaJOT>=0?'#059669':'#dc2626'}">${brechaJOT>=0?'+':''}${brechaJOT}</div>
    <div style="font-size:6pt;color:#475569;font-weight:700">BRECHA</div>
  </div>
  <div style="text-align:center">
    <div style="font-size:16pt;font-weight:900;color:#7c3aed">${proyeccionCierre}</div>
    <div style="font-size:6pt;color:#475569;font-weight:700">PROY. CIERRE</div>
  </div>
</div>

<div class="sec">📊 KPIs Estratégicos — CRM &amp; JOT</div>
<div class="kg6">
${[
  {l:'Leads CRM',v:totLeads,c:'#1d4ed8',bg:'#eff6ff',sub:'total período'},
  {l:'Gestionables',v:totGest,c:'#7c3aed',bg:'#faf5ff',sub:`${totLeads>0?((totGest/totLeads)*100).toFixed(0):'—'}% del total`},
  {l:'Ventas CRM',v:totVentasCRM,c:'#0891b2',bg:'#f0f9ff',sub:'etapa V.SUBIDA'},
  {l:'Ingresos JOT',v:totJOT,c:brechaJOT>=0?'#059669':'#dc2626',bg:brechaJOT>=0?'#f0fdf4':'#fef2f2',sub:`meta día: ${metaAjustadaHoy}`},
  {l:'Activos Mes',v:totActivos-totBacklog,c:'#16a34a',bg:'#f0fdf4',sub:`+${totBacklog} backlog`},
  {l:'Conv. Lead→JOT',v:`${convLead_JOT}%`,c:'#d97706',bg:'#fffbeb',sub:'conversión total'},
].map(k=>`<div class="kc" style="background:${k.bg};border-color:${k.c}40"><div class="lbl">${k.l}</div><div class="val" style="color:${k.c}">${k.v}</div><div class="sub">${k.sub}</div></div>`).join('')}
</div>
<div class="kg6">
${[
  {l:'Efectividad',v:`${f1(pctEfect)}%`,c:sf(pctEfect,40,28),bg:'#f8fafc',sub:'JOT / gestionables'},
  {l:'Tasa Instal.',v:`${f1(pctInst)}%`,c:sf(pctInst,88,75),bg:'#f8fafc',sub:'activos / JOT'},
  {l:'Descarte',v:`${f1(pctDesc)}%`,c:pctDesc<=30?'#059669':pctDesc<=40?'#d97706':'#dc2626',bg:'#f8fafc',sub:'≤30% óptimo'},
  {l:'Efic. vs Pauta',v:`${f1(pctEfic)}%`,c:sf(pctEfic,20,12),bg:'#f8fafc',sub:'activos / leads'},
  {l:'Tarjeta Créd.',v:`${f1(pctTjt)}%`,c:'#0891b2',bg:'#f0f9ff',sub:'% sobre JOT'},
  {l:'Por Regular.',v:totReg,c:totReg>5?'#dc2626':totReg>0?'#d97706':'#059669',bg:totReg>5?'#fef2f2':totReg>0?'#fffbeb':'#f0fdf4',sub:totReg>0?'atención requerida':'sin pendientes'},
].map(k=>`<div class="kc" style="background:${k.bg};border-color:${k.c}40"><div class="lbl">${k.l}</div><div class="val" style="color:${k.c}">${k.v}</div><div class="sub">${k.sub}</div></div>`).join('')}
</div>

<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
  <div>
    <div class="sec" style="margin-top:4px">🔽 Embudo CRM — Etapas de Negociación</div>
    <div class="funnel">
    ${embudo.map((e,i)=>{
      const pct=((Number(e.total)/totEmbudo)*100).toFixed(1);
      const w=Math.max(8,Math.round(Number(e.total)/totEmbudo*100));
      const col=colorEmb[i%colorEmb.length];
      const nom=(e.etapa||'—').length>28?(e.etapa||'—').substring(0,27)+'…':(e.etapa||'—');
      return`<div class="fstep"><div style="width:145px;font-size:5.5pt;text-align:right;color:#475569;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${e.etapa||''}">${nom}</div><div class="fbar-wrap"><div class="fbar" style="width:${w}%;background:${col}"><span style="color:#fff;font-size:5.3pt;font-weight:900">${e.total}</span></div></div><span style="font-size:5.5pt;color:#64748b;width:30px;text-align:right">${pct}%</span></div>`;
    }).join('')}
    </div>
  </div>
  <div>
    <div class="sec" style="margin-top:4px">📋 Estados JOT — Netlife</div>
    <div class="funnel">
    ${estadosJOT.map((e,i)=>{
      const pct=((Number(e.total)/totEstJOT)*100).toFixed(1);
      const w=Math.max(8,Math.round(Number(e.total)/totEstJOT*100));
      const col=getColorJOT(e.estado);
      return`<div class="fstep"><div style="width:110px;font-size:5.5pt;text-align:right;color:#475569;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${(e.estado||'—').substring(0,22)}</div><div class="fbar-wrap"><div class="fbar" style="width:${w}%;background:${col}"><span style="color:#fff;font-size:5.3pt;font-weight:900">${e.total}</span></div></div><span style="font-size:5.5pt;color:#64748b;width:30px;text-align:right">${pct}%</span></div>`;
    }).join('')}
    </div>
    <div style="margin-top:6px;padding:5px 8px;background:#f0f9ff;border-radius:5px;border-left:2px solid #0891b2">
      <div style="font-size:6pt;font-weight:900;color:#0891b2;margin-bottom:2px">CONVERSIÓN CRM → JOT</div>
      <div style="display:flex;gap:12px;font-size:6.5pt;color:#334155">
        <span>Ventas CRM → JOT: <b>${convCRM_JOT}%</b></span>
        <span>Lead → JOT: <b>${convLead_JOT}%</b></span>
        <span>Backlog activo: <b>${totBacklog}</b></span>
      </div>
    </div>
  </div>
</div>
<div class="ftr"><span class="ftr-logo">▌ NOVO ERP · NOVONET</span><span>Informe Gerencial 360° · CRM + JOT · Confidencial · Uso Gerencial</span><span>Pág. 1 / 4 · ${fechaStr}</span></div>

<!-- ═══════════ PÁGINA 2 — SUPERVISORES CRM + JOT ═══════════ -->
<div class="pb">
<div class="topbar"></div>
<div class="hdr">
  <div class="hdr-logo"><span class="hdr-badge">NOVO ERP</span>
    <div><h1>RENDIMIENTO POR SUPERVISOR</h1><p>CRM + JOT · Novonet · ${diaActual} ${fechaStr}</p></div>
  </div>
  <div class="hdr-r"><div class="dia">Período: ${filtros.fechaDesde} → ${filtros.fechaHasta}</div><div>Para: Gerencia y Coordinadores · Confidencial</div></div>
</div>

<div class="sec">📋 Evaluación Integral — CRM + JOT por Supervisor</div>
<table>
  <thead>
    <tr>
      <th style="text-align:left;padding-left:6px;min-width:140px">Supervisor</th>
      <th title="Leads totales CRM">Leads</th>
      <th title="Leads gestionables">Gest.</th>
      <th title="Ventas subidas CRM">V.CRM</th>
      <th title="Ingresos JOT" style="background:#065f46">JOT</th>
      <th title="Activos mismo mes" style="background:#065f46">Activ.</th>
      <th title="Backlog">Bklog</th>
      <th title="Efectividad JOT/Gestionables">Efect%</th>
      <th title="Tasa instalación">Inst%</th>
      <th title="Descarte">Desc%</th>
      <th title="Eficiencia vs pauta">Efic%</th>
      <th title="Por regularizar">Regul</th>
      <th>Est.</th>
    </tr>
  </thead>
  <tbody>
  ${sups.slice(0,14).map((s,i)=>{
    const leads=Number(s.leads_totales||0);
    const gest=Number(s.gestionables||0);
    const vcrm=Number(s.ventas_crm||0);
    const jot=Number(s.ingresos_reales||0);
    const act=Number(s.real_mes||0);
    const bk=Number(s.backlog||0);
    const ef=Number(s.efectividad_real||0);
    const inst=Number(s.tasa_instalacion||0);
    const desc=Number(s.descarte||0);
    const efic=Number(s.eficiencia||0);
    const reg=Number(s.por_regularizar||0);
    const est=jot>=12?'🟢':jot>=6?'🟡':'🔴';
    const bg=i%2===1?'background:#f0f6ff;':'';
    return`<tr style="${bg}">
      <td class="tdn">${s.nombre_grupo||'—'}</td>
      <td>${leads}</td>
      <td>${gest}</td>
      <td style="color:#0891b2;font-weight:700">${vcrm}</td>
      <td style="color:${sf(jot,12,6)};font-weight:900;background:${jot>=12?'#f0fdf4':jot>=6?'#fffbeb':'#fef2f2'}">${jot}</td>
      <td style="color:#059669;font-weight:700">${act}</td>
      <td style="color:${bk>3?'#d97706':'#64748b'}">${bk}</td>
      <td style="color:${sf(ef,40,28)};font-weight:700">${f1(ef)}%</td>
      <td style="color:${sf(inst,88,75)};font-weight:700">${f1(inst)}%</td>
      <td style="color:${desc<=30?'#059669':desc<=40?'#d97706':'#dc2626'}">${f1(desc)}%</td>
      <td style="color:${sf(efic,20,12)}">${f1(efic)}%</td>
      <td style="color:${reg>2?'#dc2626':reg>0?'#d97706':'#64748b'}">${reg}</td>
      <td>${est}</td>
    </tr>`;
  }).join('')}
  <tr class="tot">
    <td class="tdn" style="color:#fff">▶ TOTAL / PROM.</td>
    <td>${totLeads}</td>
    <td>${totGest}</td>
    <td>${totVentasCRM}</td>
    <td>${totJOT}</td>
    <td>${totActivos-totBacklog}</td>
    <td>${totBacklog}</td>
    <td>${f1(pctEfect)}%</td>
    <td>${f1(pctInst)}%</td>
    <td>${f1(pctDesc)}%</td>
    <td>${f1(pctEfic)}%</td>
    <td>${totReg}</td>
    <td>—</td>
  </tr>
  </tbody>
</table>

<div class="sec green">🏆 TOP 3 — Estrategia a Replicar</div>
<div class="pgrid3">
${top3.map((s,i)=>{
  const jot=Number(s.ingresos_reales||0),gest=Number(s.gestionables||0);
  const ef=Number(s.efectividad_real||0),inst=Number(s.tasa_instalacion||0);
  const vcrm=Number(s.ventas_crm||0);
  const clr=['#059669','#0284c7','#7c3aed'][i];
  const bg=['#f0fdf4','#f0f9ff','#faf5ff'][i];
  const bc=['#10b981','#38bdf8','#a78bfa'][i];
  return`<div class="pcard" style="background:${bg};border-color:${bc}">
    <div style="display:flex;align-items:center;gap:6px">
      <span style="font-size:13pt;font-weight:900;color:${clr}">#${i+1}</span>
      <div><div class="pname">${s.nombre_grupo||'—'}</div>
      <div class="pmeta"><span>JOT: <b>${jot}</b></span><span>CRM: <b>${vcrm}</b></span><span>Efect: <b>${f1(ef)}%</b></span><span>Inst: <b>${f1(inst)}%</b></span></div></div>
    </div>
    <div class="ptip" style="border-color:${bc}">💡 ${estrategiaTop(s,i)}</div>
  </div>`;
}).join('')}
</div>
<div class="sec danger">🚨 Focos de Intervención</div>
<div class="pgrid3">
${bot3.slice(0,3).map(s=>{
  const jot=Number(s.ingresos_reales||0),ef=Number(s.efectividad_real||0);
  const desc=Number(s.descarte||0),inst=Number(s.tasa_instalacion||0);
  const causas=[];
  if(ef<20) causas.push(`Efectividad ${f1(ef)}% — revisar script y proceso de cierre`);
  if(desc>40) causas.push(`Descarte ${f1(desc)}% — calidad de leads o contactabilidad baja`);
  if(inst<75) causas.push(`Instalación ${f1(inst)}% — revisar coordinación técnica`);
  if(jot<4) causas.push(`Producción mínima (${jot} JOT) — acompañamiento directo urgente`);
  if(!causas.length) causas.push(`Métricas bajo el promedio del equipo — agendar reunión 1:1`);
  return`<div class="pcard" style="background:#fef2f2;border-color:#fca5a5">
    <div style="display:flex;align-items:center;gap:6px">
      <span style="font-size:12pt;font-weight:900;color:#dc2626">⚠️</span>
      <div><div class="pname">${s.nombre_grupo||'—'}</div>
      <div class="pmeta"><span>JOT: <b style="color:#dc2626">${jot}</b></span><span>Efect: <b style="color:#dc2626">${f1(ef)}%</b></span><span>Desc: <b style="color:#dc2626">${f1(desc)}%</b></span></div></div>
    </div>
    <div class="ptip" style="border-color:#ef4444;background:#fff5f5">🔧 ${causas[0]}</div>
  </div>`;
}).join('')}
</div>
<div class="ftr"><span class="ftr-logo">▌ NOVO ERP · NOVONET</span><span>Informe Gerencial 360° · Confidencial · Generado: ${horaStr}</span><span>Pág. 2 / 4 · ${fechaStr}</span></div>
</div>

<!-- ═══════════ PÁGINA 3 — ESTRATEGIA & PLAN DE ACCIÓN ═══════════ -->
<div class="pb">
<div class="topbar"></div>
<div class="hdr">
  <div class="hdr-logo"><span class="hdr-badge">NOVO ERP</span>
    <div><h1>ANÁLISIS ESTRATÉGICO &amp; PLAN DE ACCIÓN</h1><p>Novonet · ${diaActual} ${fechaStr}</p></div>
  </div>
  <div class="hdr-r"><div class="dia">Para: Gerencia General &amp; Coordinadores</div><div>Confidencial · Uso Interno</div></div>
</div>

<div class="sec">🔮 Proyección Operativa</div>
<div class="pgrid2" style="margin-bottom:10px">
  <div class="pcrd" style="background:#f0f9ff;border-color:#38bdf8">
    <div class="pl" style="color:#0369a1">📈 Cierre Estimado Hoy</div>
    <div class="pv" style="color:#0369a1">${proyeccionCierre} JOT</div>
    <div class="pd">
      Ritmo: ${totJOT} JOT en el ${(pctDia*100).toFixed(0)}% del día · Meta ajustada: ${metaAjustadaHoy}${esFinDeSemana?' (FDS)':''}<br/>
      Ventas CRM registradas: ${totVentasCRM} · Conversión CRM→JOT: ${convCRM_JOT}%<br/>
      ${brechaJOT>=0?'✅ Tendencia positiva — mantener cadencia de cierres':'⚠️ Acelerar ritmo — priorizar leads con alta intención de compra'}
    </div>
  </div>
  <div class="pcrd" style="background:${mananaEsFDS?'#fffbeb':'#f0fdf4'};border-color:${mananaEsFDS?'#fbbf24':'#10b981'}">
    <div class="pl" style="color:${mananaEsFDS?'#92400e':'#065f46'}">🎯 Meta ${diaManana}</div>
    <div class="pv" style="color:${mananaEsFDS?'#d97706':'#059669'}">${proyeccionManana} JOT</div>
    <div class="pd">
      ${mananaEsFDS?`⚠️ Fin de semana — factor ${Math.round(factorManana*100)}% aplicado<br/>Priorizar leads de alta intención sobre volumen<br/>Activar solo equipo rotativo`:`📅 Jornada completa — meta estándar ${META_DIA} JOT<br/>Briefing 07:45 con supervisores — asignaciones del día<br/>Revisar backlog y regularizaciones pendientes`}
    </div>
  </div>
</div>

<div class="sec">⚡ Plan de Acción Gerencial — ${diaManana.toUpperCase()}</div>
${acciones.slice(0,7).map((a,i)=>`
<div class="aitem" style="background:${i%2===0?'#f8fafc':'white'}">
  <span class="ai">${a.i}</span>
  <div><span class="at">${i+1}. ${a.t}</span><span class="ad">${a.d}</span></div>
</div>`).join('')}

<div class="sec warn" style="margin-top:9px">📐 Análisis de Eficiencia Comercial</div>
<table>
  <thead><tr>
    <th style="text-align:left;padding-left:6px">Indicador</th>
    <th>Valor Actual</th>
    <th>Benchmark</th>
    <th>Estado</th>
    <th style="text-align:left;padding-left:6px">Interpretación Gerencial</th>
  </tr></thead>
  <tbody>
  ${[
    {ind:'Efectividad (JOT/Gestionables)',val:`${f1(pctEfect)}%`,bench:'≥40%',ok:pctEfect>=40,int:pctEfect>=40?'Equipo convierte por encima del estándar. Mantener y documentar proceso.':pctEfect>=28?'Brecha moderada. Revisar calidad de leads y proceso de seguimiento.':'Efectividad crítica. Intervención inmediata en proceso de cierre.'},
    {ind:'Tasa de Instalación (Activos/JOT)',val:`${f1(pctInst)}%`,bench:'≥88%',ok:pctInst>=88,int:pctInst>=88?'Excelente retención post-cierre. Coordinación técnica eficiente.':pctInst>=75?'Nivel aceptable con margen de mejora en seguimiento técnico.':'Alto riesgo de churn. Revisar proceso técnico y satisfacción del cliente.'},
    {ind:'Descarte sobre Gestionables',val:`${f1(pctDesc)}%`,bench:'≤30%',ok:pctDesc<=30,int:pctDesc<=30?'Calidad de leads y contactabilidad en rango óptimo.':pctDesc<=40?'Descarte moderado. Revisar segmentación de campaña.':'Descarte alto. Ajustar fuentes de leads y criterios de calificación.'},
    {ind:'Eficiencia vs Pauta (Activos/Leads)',val:`${f1(pctEfic)}%`,bench:'≥20%',ok:pctEfic>=20,int:pctEfic>=20?'Retorno de inversión en pauta dentro del rango esperado.':pctEfic>=12?'ROI de pauta bajo. Optimizar segmentación y creativos.':'ROI crítico. Revisar estrategia de pauta urgentemente.'},
    {ind:'Conversión Lead→JOT',val:`${convLead_JOT}%`,bench:'≥17%',ok:Number(convLead_JOT)>=17,int:Number(convLead_JOT)>=17?'Funnel completo saludable desde captación hasta activación.':'Pérdida en el funnel CRM→JOT. Identificar etapa de mayor fuga.'},
    {ind:'Tarjeta de Crédito % JOT',val:`${f1(pctTjt)}%`,bench:'≥30%',ok:pctTjt>=30,int:pctTjt>=30?'Mix de pago favorable. Menor riesgo de rechazo técnico.':'Predomina efectivo/cuenta. Mayor riesgo en proceso de activación.'},
  ].map((r,i)=>`<tr style="${i%2===1?'background:#f0f6ff;':''}">
    <td class="tdn">${r.ind}</td>
    <td style="font-weight:900;color:${r.ok?'#059669':'#dc2626'};text-align:center">${r.val}</td>
    <td style="color:#64748b;text-align:center">${r.bench}</td>
    <td style="text-align:center">${r.ok?'<span class="pill" style="background:#dcfce7;color:#166534">✓ OK</span>':'<span class="pill" style="background:#fef2f2;color:#991b1b">✗ ATENCIÓN</span>'}</td>
    <td class="tdn" style="font-size:6.3pt;font-weight:400;color:#475569">${r.int}</td>
  </tr>`).join('')}
  </tbody>
</table>
<div class="ftr"><span class="ftr-logo">▌ NOVO ERP · NOVONET</span><span>Informe Gerencial 360° · Confidencial · Generado: ${horaStr}</span><span>Pág. 3 / 4 · ${fechaStr}</span></div>
</div>

<!-- ═══════════ PÁGINA 4 — RENDIMIENTO POR ASESOR ═══════════ -->
<div class="pb">
<div class="topbar"></div>
<div class="hdr">
  <div class="hdr-logo"><span class="hdr-badge">NOVO ERP</span>
    <div><h1>RENDIMIENTO INDIVIDUAL — ASESORES</h1><p>CRM + JOT · Novonet · ${diaActual} ${fechaStr}</p></div>
  </div>
  <div class="hdr-r"><div class="dia">Período: ${filtros.fechaDesde} → ${filtros.fechaHasta}</div><div>Top ${asesoresPDF.length} asesores por Ingresos JOT · Confidencial</div></div>
</div>
<div class="sec">👤 Tabla de Rendimiento Individual — CRM + JOT</div>
${asesoresPDF.length>0?`
<table>
  <thead><tr>
    <th style="text-align:left;padding-left:6px;min-width:150px">#&nbsp; Asesor</th>
    <th>Leads</th><th>Gest.</th><th>V.CRM</th>
    <th style="background:#065f46">JOT</th>
    <th style="background:#065f46">Activ.</th>
    <th>Bklog</th><th>Efect%</th><th>Inst%</th><th>Desc%</th><th>Regul</th><th>Est.</th>
  </tr></thead>
  <tbody>
  ${asesoresPDF.map((a,i)=>{
    const leads=Number(a.leads_totales||0);
    const gest=Number(a.gestionables||0);
    const vcrm=Number(a.ventas_crm||0);
    const jot=Number(a.ingresos_reales||0);
    const act=Number(a.real_mes||0);
    const bk=Number(a.backlog||0);
    const ef=Number(a.efectividad_real||0);
    const inst=Number(a.tasa_instalacion||0);
    const desc=Number(a.descarte||0);
    const reg=Number(a.por_regularizar||0);
    const est=jot>=5?'🟢':jot>=2?'🟡':'🔴';
    const bg=i%2===1?'background:#f0f6ff;':'';
    return`<tr style="${bg}">
      <td class="tdn"><span style="color:#94a3b8;font-size:5.5pt;margin-right:4px">${i+1}.</span>${a.nombre_grupo||'—'}</td>
      <td>${leads}</td><td>${gest}</td>
      <td style="color:#0891b2;font-weight:700">${vcrm}</td>
      <td style="color:${sf(jot,5,2)};font-weight:900;background:${jot>=5?'#f0fdf4':jot>=2?'#fffbeb':'#fef2f2'}">${jot}</td>
      <td style="color:#059669;font-weight:700">${act}</td>
      <td style="color:${bk>2?'#d97706':'#64748b'}">${bk}</td>
      <td style="color:${sf(ef,40,28)};font-weight:700">${f1(ef)}%</td>
      <td style="color:${sf(inst,88,75)};font-weight:700">${f1(inst)}%</td>
      <td style="color:${desc<=30?'#059669':desc<=40?'#d97706':'#dc2626'}">${f1(desc)}%</td>
      <td style="color:${reg>2?'#dc2626':reg>0?'#d97706':'#64748b'}">${reg}</td>
      <td>${est}</td>
    </tr>`;
  }).join('')}
  <tr class="tot">
    <td class="tdn" style="color:#fff">▶ TOTAL / PROMEDIO EQUIPO</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.leads_totales||0),0)}</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.gestionables||0),0)}</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.ventas_crm||0),0)}</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.ingresos_reales||0),0)}</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.real_mes||0),0)}</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.backlog||0),0)}</td>
    <td>${(asesoresPDF.reduce((s,a)=>s+Number(a.efectividad_real||0),0)/Math.max(asesoresPDF.length,1)).toFixed(1)}%</td>
    <td>${(asesoresPDF.reduce((s,a)=>s+Number(a.tasa_instalacion||0),0)/Math.max(asesoresPDF.length,1)).toFixed(1)}%</td>
    <td>${(asesoresPDF.reduce((s,a)=>s+Number(a.descarte||0),0)/Math.max(asesoresPDF.length,1)).toFixed(1)}%</td>
    <td>${asesoresPDF.reduce((s,a)=>s+Number(a.por_regularizar||0),0)}</td>
    <td>—</td>
  </tr>
  </tbody>
</table>`:'<p style="color:#94a3b8;padding:8px;font-size:7pt">No hay datos de asesores para el período seleccionado.</p>'}
<div style="margin-top:8px;padding:7px 10px;background:#f0f6ff;border-radius:5px;border-left:3px solid #2563eb;font-size:6.5pt;color:#334155">
  <b style="color:#1A3A6E;display:block;margin-bottom:3px">📌 Leyenda de Indicadores</b>
  <span style="margin-right:12px"><b>JOT</b> = Ingresos registrados en JotForm (ventas activadas)</span>
  <span style="margin-right:12px"><b>V.CRM</b> = Ventas subidas en Bitrix (etapa "Venta Subida")</span>
  <span style="margin-right:12px"><b>Efect%</b> = JOT / Gestionables · Bench ≥40%</span>
  <span style="margin-right:12px"><b>Inst%</b> = Activos / JOT · Bench ≥88%</span>
  <span><b>🟢</b> ≥meta &nbsp;<b>🟡</b> riesgo &nbsp;<b>🔴</b> bajo meta</span>
</div>
<div class="ftr"><span class="ftr-logo">▌ NOVO ERP · NOVONET</span><span>Informe Gerencial 360° · CRM + JOT · Confidencial · Generado: ${horaStr}</span><span>Pág. 4 / 4 · ${fechaStr}</span></div>
</div>
<script>window.onload=()=>setTimeout(()=>window.print(),400);</script>
</body></html>`;

    const w = window.open('', '_blank', 'width=960,height=800');
    if (w) { w.document.write(html); w.document.close(); }
  };

  useEffect(() => {
    if (tabActiva === "GENERAL") fetchDashboard();
    else if (tabActiva === "MONITOREO") fetchKpiDiario();
    else if (tabActiva === "REPORTE180") fetchReporte180();
  }, [tabActiva]);

  // ──────────────────────────────────────────────────────────────────────────
  // FORZAR REFRESH: Novonet lee de tablas con caché en memoria del servidor
  // (TTL 2 min). Ctrl+Shift+R NO lo limpia. Este botón vacía ese caché en el
  // servidor y luego re-consulta la pestaña activa con datos frescos de la BD.
  // ──────────────────────────────────────────────────────────────────────────
  const forzarRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (filtros.fechaDesde) params.set('fechaDesde', filtros.fechaDesde);
      if (filtros.fechaHasta) params.set('fechaHasta', filtros.fechaHasta);
      await fetchConSesion(
        `${import.meta.env.VITE_API_URL}${apiBase}/force-refresh?${params}`,
        { method: 'POST', headers: { 'Cache-Control': 'no-cache' } }
      );
    } catch (e) {
      console.error('Error force-refresh Novonet:', e);
    } finally {
      if (tabActiva === "GENERAL") fetchDashboard(filtros);
      else if (tabActiva === "MONITOREO") fetchKpiDiario();
      else if (tabActiva === "REPORTE180") fetchReporte180(filtros180);
      setRefreshing(false);
    }
  };

  const descargarExcel = (tipo) => {
    const list = tipo === "CRM" ? data.dataCRM : data.dataNetlife;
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

  const abrirConsultaMasterCRM = async () => {
    setConsultaMasterCRM({ abierta: true, loading: true, rows: [], error: '' });
    try {
      const params = new URLSearchParams({
        fechaDesde: filtrosAplicados.fechaDesde,
        fechaHasta: filtrosAplicados.fechaHasta,
      });
      const res = await fetchConSesion(`${import.meta.env.VITE_API_URL}/api/indicadores/detalle-crm-master?${params}`);
      const result = await res.json();
      if (!res.ok || !result.success) throw new Error(result.error || `Error HTTP ${res.status}`);
      setConsultaMasterCRM({ abierta: true, loading: false, rows: result.rows || [], error: '' });
    } catch (error) {
      setConsultaMasterCRM({ abierta: true, loading: false, rows: [], error: error.message || 'No se pudo cargar la consulta master' });
    }
  };

  const descargarConsultaMasterCRM = () => {
    if (!consultaMasterCRM.rows.length) return;
    const ws = XLSX.utils.json_to_sheet(consultaMasterCRM.rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'CRM MASTER');
    XLSX.writeFile(wb, `Detalle_CRM_Master_${filtrosAplicados.fechaDesde}_${filtrosAplicados.fechaHasta}.xlsx`);
  };

  // Las tarjetas usan el mismo nivel de detalle que la tabla por asesor,
  // referencia operativa validada. Evita divergencias por mapeos de supervisor.
  const stats = useMemo(() => calcularStatsIndicadores(data), [data]);

  const META_DIA = 65;
  const ETAPAS_JOTFORM  = ['ACTIVO','ASIGNADO','PREPLANIIFICADO','PLANIIFICADO','RECHAZADO','REPLANIFICADO','DESISTE DEL SERVICIO','PRESERVICIO','FIN DE GESTION','FACTIBLE'];

  const CustomBarLabel = ({ x, y, width, value }) => !value ? null : <text x={x + width / 2} y={y + 18} fill="#ffffff" textAnchor="middle" fontSize={10} fontWeight="900">{value}</text>;
  const CustomActivosLabel = ({ x, y, width, value }) => !value ? null : <text x={x + width / 2} y={y - 4} fill="#60a5fa" textAnchor="middle" fontSize={9} fontWeight="900">{value}</text>;
  const CustomFaltanteLabel = ({ x, y, width, value }) => !value ? null : <text x={x + width / 2} y={y - 4} fill="#f87171" textAnchor="middle" fontSize={9} fontWeight="900">-{value}</text>;
  const CustomXAxisTickVertical = ({ x, y, payload }) => {
    const nombre = (payload.value || '').length > 14 ? payload.value.substring(0, 14) + '…' : payload.value;
    return <g transform={`translate(${x},${y})`}><text x={0} y={0} dy={4} textAnchor="end" fill="#94a3b8" fontSize={8} fontWeight={700} transform="rotate(-55)">{nombre}</text></g>;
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
              <td className="py-2.5 px-2 text-[11px] font-black text-violet-600 text-right">{d.ingresados} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.ingresados, TOT_PLANES_DASH.ing)})</span></td>
              <td className="py-2.5 px-2 text-[11px] font-black text-emerald-600 text-right">{d.activos} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.activos, TOT_PLANES_DASH.act)})</span></td>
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

  // FIX: label del funnel usa los campos correctos (etapa y total del payload)
  const CustomFunnelLabel = ({ x, y, width, height, index }) => {
    if (height < 22) return null;
    const item = (data.graficoEmbudo || [])[index];
    if (!item) return null;
    const pct = ((Number(item.total) / totalBaseEmbudo) * 100).toFixed(1);
    return (
      <text x={x + width / 2} y={y + height / 2} fill="#ffffff" textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight="900">
        {`${item.etapa} = ${item.total} (${pct}%)`}
      </text>
    );
  };

  // FIX: mapeo de datos para gráficas de monitoreo — campos correctos del backend
  const dataGraficoAsesores = (monitoreoData.asesores || []).map(a => {
    const g   = Number(a.real_dia_leads   || 0);
    const j   = Number(a.v_subida_jot_hoy || 0);
    const crm = Number(a.v_subida_crm_hoy || 0);
    const act = Number(a.activos_jot_hoy  || 0);
    const pct = (num, den) => den > 0 ? parseFloat(((num / den) * 100).toFixed(1)) : 0;
    return { nombre: a.nombre_grupo, gestionables: g, jot: j, crm, activos: act,
      efect_jot:   pct(j,   g),
      efect_crm:   pct(crm, g),
      efect_pauta: pct(act, g),
    };
  });
  const dataGraficoSupervisores = (monitoreoData.supervisores || []).map(s => {
    const g   = Number(s.real_dia_leads   || 0);
    const j   = Number(s.v_subida_jot_hoy || 0);
    const crm = Number(s.v_subida_crm_hoy || 0);
    const act = Number(s.activos_jot_hoy  || 0);
    const pct = (num, den) => den > 0 ? parseFloat(((num / den) * 100).toFixed(1)) : 0;
    return { nombre: s.nombre_grupo, gestionables: g, jot: j, crm, activos: act,
      efect_jot:   pct(j,   g),
      efect_crm:   pct(crm, g),
      efect_pauta: pct(act, g),
    };
  });

  const totalBarrasDia = (data.graficoBarrasDia || []).reduce((acc, d) => acc + Number(d.total || 0), 0);

  // ── NUEVO: total + datos para gráfico de activaciones por j_fecha_activacion_netlife ──
  // Usa activacionesFiltradas cuando el usuario ha aplicado filtros independientes;
  // si no hay filtro activo (null), toma los datos del dashboard.
  const fuenteActivaciones = activacionesFiltradas !== null ? activacionesFiltradas : (data.graficoActivacionesDia || []);
  const totalActivacionesDia = fuenteActivaciones.reduce((acc, d) => acc + Number(d.activaciones || 0), 0);
  const dataActivacionesSemaforo = useMemo(() =>
    fuenteActivaciones.map(d => {
      const fechaStr = d.fecha instanceof Date ? d.fecha.toISOString() : String(d.fecha || '');
      return {
        ...d,
        fechaDia:     formatFechaCorta(fechaStr),
        activaciones: Number(d.activaciones || 0),
      };
    }), [fuenteActivaciones]);

  // FIX: formatFechaCorta normaliza tanto Date objects como strings ISO
  const dataBarrasConSemaforo = useMemo(() =>
    (data.graficoBarrasDia || []).map(d => {
      const fechaStr = d.fecha instanceof Date ? d.fecha.toISOString() : String(d.fecha || '');
      return {
        ...d,
        fecha:    fechaStr,            // conservar el string para el XAxis
        fechaDia: formatFechaCorta(fechaStr),  // solo el número del día
        faltante: Math.max(0, META_DIA - Number(d.total)),
        activos:  Number(d.activos || 0),  // FIX: ahora el backend envía este campo
        _cumple:  Number(d.total) >= META_DIA,
        _pct:     META_DIA > 0 ? Number(d.total) / META_DIA : 0,
      };
    }), [data.graficoBarrasDia]);

  const dataCRMFiltrada = useMemo(() => {
    if (!diaFiltrado) return data.dataCRM || [];
    return (data.dataCRM || []).filter(r => {
      const fecha = String(r.FECHA_CREACION_CRM || r.fecha || r.creado_el_fecha || '');
      const dia   = formatFechaCorta(fecha);
      return dia === String(diaFiltrado);
    });
  }, [data.dataCRM, diaFiltrado]);

  const inputCls  = "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none focus:border-blue-500 transition-colors uppercase";
  const selectCls = "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none appearance-none uppercase";

  // ── Gráfico barras con semáforo + click ───────────────────────────────────
  const GraficoBarrasDia = () => (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={dataBarrasConSemaforo}
        margin={{ top: 24, right: 10, left: 0, bottom: 50 }}
        barCategoryGap="20%"
        barGap={2}
        onClick={handleClickBarra}
        style={{ cursor: 'pointer' }}
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1e293b" />
        <XAxis
          dataKey="fecha"
          axisLine={false}
          tickLine={false}
          tickFormatter={formatFechaCorta}
          interval="preserveStartEnd"
          tick={({ x, y, payload }) => {
            const dia   = formatFechaCorta(payload.value);
            const item  = dataBarrasConSemaforo.find(d => formatFechaCorta(String(d.fecha)) === dia);
            const color = item?._cumple ? '#10b981' : item?._pct >= 0.8 ? '#f59e0b' : '#ef4444';
            const sel   = diaFiltrado === dia;
            return (
              <g transform={`translate(${x},${y})`}>
                <text x={0} y={0} dy={12} textAnchor="middle" fill={sel ? '#fff' : color} fontSize={sel ? 11 : 10} fontWeight={sel ? 900 : 700}>
                  {dia}
                </text>
                {sel && <circle cx={0} cy={22} r={3} fill="#fff" />}
              </g>
            );
          }}
        />
        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#475569', fontSize: 9 }} domain={[0, dataMax => Math.max(dataMax, 70)]} />
        <Tooltip content={<TooltipBarrasDia metaDia={META_DIA} />} />
        <ReferenceLine y={META_DIA} stroke="#facc15" strokeDasharray="4 3" strokeWidth={1.5} label={{ value: `META ${META_DIA}`, fill: '#facc15', fontSize: 8, fontWeight: 900, position: 'insideTopRight' }} />
        <Bar dataKey="total" stackId="a" shape={<BarraSemaforo meta={META_DIA} />} radius={[0,0,0,0]} barSize={22}>
          <LabelList dataKey="total" content={CustomBarLabel} />
        </Bar>
        <Bar dataKey="faltante" stackId="a" fill="rgba(239,68,68,0.25)" radius={[4,4,0,0]} barSize={22}>
          <LabelList dataKey="faltante" content={CustomFaltanteLabel} />
        </Bar>
        <Bar dataKey="activos" fill="#60a5fa" radius={[4,4,0,0]} barSize={12}>
          <LabelList dataKey="activos" content={CustomActivosLabel} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );

  // ── NUEVO: gráfico de activaciones reales por fecha de activación Netlife ──
  const GraficoActivacionesDia = () => (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={dataActivacionesSemaforo}
        margin={{ top: 24, right: 10, left: 0, bottom: 50 }}
        barCategoryGap="20%"
      >
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1e293b" />
        <XAxis
          dataKey="fecha"
          axisLine={false}
          tickLine={false}
          tickFormatter={formatFechaCorta}
          interval="preserveStartEnd"
          tick={{ fill: '#7c3aed', fontSize: 10, fontWeight: 700 }}
        />
        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#475569', fontSize: 9 }} />
        <Tooltip content={<TooltipActivaciones />} />
        <Bar dataKey="activaciones" fill="#7c3aed" radius={[4, 4, 0, 0]} barSize={22}>
          <LabelList dataKey="activaciones" position="top" style={{ fill: '#7c3aed', fontSize: 9, fontWeight: 900 }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );

  const GraficoEmbudo = () => (
    <div className="flex gap-4 h-full">
      <div className="flex-1 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={dataEmbudoPorDia} margin={{top:24,right:8,left:0,bottom:34}} barCategoryGap="22%">
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9"/>
            <XAxis dataKey="fechaDia" axisLine={false} tickLine={false}
              tick={{fill:'#94a3b8',fontSize:9,fontWeight:700}}/>
            <YAxis axisLine={false} tickLine={false} tick={{fill:'#94a3b8',fontSize:9}}/>
            <Tooltip content={<TooltipEmbudoDia/>}/>
            {etapasEmbudoOrdenadas.map((etapa, index) => (
              <Bar key={etapa} dataKey={(row) => row[etapa] || 0} name={etapa} stackId="embudoDia" isAnimationActive={false}
                fill={colorEtapaEmbudo(etapa)}
                radius={index === etapasEmbudoOrdenadas.length - 1 ? [6,6,0,0] : [0,0,0,0]}>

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
      <div className="w-[180px] overflow-y-auto flex flex-col gap-1.5 py-1 pr-1">
          {(data.graficoEmbudo || []).map((entry, index) => {
          const pct = ((Number(entry.total) / totalBaseEmbudo) * 100).toFixed(1);
          return (
            <div key={index} className="flex items-center gap-2 min-w-0">
              <div className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: colorEtapaEmbudo(entry.etapa) }} />
              <span className="text-[8px] text-slate-400 truncate leading-tight flex-1 uppercase">{entry.etapa}</span>
              <span className="text-[8px] font-black text-slate-800 shrink-0">{entry.total}</span>
              <span className="text-[8px] font-bold text-slate-400 shrink-0">({pct}%)</span>
            </div>
          );
        })}
      </div>
    </div>
  );

  const TooltipEfect = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    return (
      <div style={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8, padding: '8px 12px', fontSize: 9 }}>
        <div style={{ color: '#94a3b8', fontWeight: 700, marginBottom: 4 }}>{label}</div>
        {payload.map((p, i) => <div key={i} style={{ color: p.color, fontWeight: 800 }}>{p.name}: {p.value}{typeof p.value === 'number' && p.name.startsWith('%') ? '%' : ''}</div>)}
      </div>
    );
  };

  const GraficoAsesores = () => (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={dataGraficoAsesores} margin={{ top: 20, right: 45, left: 0, bottom: 80 }} barCategoryGap="20%" barGap={2}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1e293b" />
        <XAxis dataKey="nombre" axisLine={false} tickLine={false} tick={<CustomXAxisTickVertical />} interval={0} />
        <YAxis yAxisId="vol" axisLine={false} tickLine={false} tick={{ fill: '#475569', fontSize: 9 }} />
        <YAxis yAxisId="pct" orientation="right" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 9 }} unit="%" domain={[0, 'auto']} width={38} />
        <Tooltip content={<TooltipEfect />} />
        <Legend wrapperStyle={{ fontSize: 8, paddingTop: 4 }}
          formatter={v => ({ gestionables:'Gestionables', jot:'JOT', crm:'CRM V.Sub.', activos:'Activos',
            efect_jot:'% Ef.JOT', efect_crm:'% Ef.CRM', efect_pauta:'% Ef.Pauta' }[v] || v)} />
        <Bar yAxisId="vol" dataKey="gestionables" fill="#8b5cf6" radius={[4,4,0,0]} barSize={12} label={{ position:'top', fill:'#c4b5fd', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="gestionables" content={ValorBarra} />
        </Bar>
        <Bar yAxisId="vol" dataKey="jot"          fill="#10b981" radius={[4,4,0,0]} barSize={12} label={{ position:'top', fill:'#6ee7b7', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="jot" content={ValorBarra} />
        </Bar>
        <Bar yAxisId="vol" dataKey="crm"          fill="#3b82f6" radius={[4,4,0,0]} barSize={12} label={{ position:'top', fill:'#93c5fd', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="crm" content={ValorBarra} />
        </Bar>
        <Bar yAxisId="vol" dataKey="activos"      fill="#f59e0b" radius={[4,4,0,0]} barSize={12} label={{ position:'top', fill:'#fde68a', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="activos" content={ValorBarra} />
        </Bar>
        <Line yAxisId="pct" type="monotone" dataKey="efect_jot"   stroke="#10b981" strokeWidth={2} dot={{ r:3, fill:'#10b981', strokeWidth:0 }}>
          <LabelList dataKey="efect_jot"   position="top" style={{ fontSize:7, fill:'#10b981', fontWeight:800 }} formatter={v => v>0?`${v}%`:''} />
        </Line>
        <Line yAxisId="pct" type="monotone" dataKey="efect_crm"   stroke="#3b82f6" strokeWidth={2} dot={{ r:3, fill:'#3b82f6', strokeWidth:0 }} strokeDasharray="5 3">
          <LabelList dataKey="efect_crm"   position="top" style={{ fontSize:7, fill:'#3b82f6', fontWeight:800 }} formatter={v => v>0?`${v}%`:''} />
        </Line>
        <Line yAxisId="pct" type="monotone" dataKey="efect_pauta" stroke="#f59e0b" strokeWidth={2} dot={{ r:3, fill:'#f59e0b', strokeWidth:0 }} strokeDasharray="2 2">
          <LabelList dataKey="efect_pauta" position="top" style={{ fontSize:7, fill:'#f59e0b', fontWeight:800 }} formatter={v => v>0?`${v}%`:''} />
        </Line>
      </ComposedChart>
    </ResponsiveContainer>
  );

  const GraficoSupervisores = () => (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={dataGraficoSupervisores} margin={{ top: 20, right: 45, left: 0, bottom: 80 }} barCategoryGap="20%" barGap={2}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#1e293b" />
        <XAxis dataKey="nombre" axisLine={false} tickLine={false} tick={<CustomXAxisTickVertical />} interval={0} />
        <YAxis yAxisId="vol" axisLine={false} tickLine={false} tick={{ fill: '#475569', fontSize: 9 }} />
        <YAxis yAxisId="pct" orientation="right" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 9 }} unit="%" domain={[0, 'auto']} width={38} />
        <Tooltip content={<TooltipEfect />} />
        <Legend wrapperStyle={{ fontSize: 8, paddingTop: 4 }}
          formatter={v => ({ gestionables:'Gestionables', jot:'JOT', crm:'CRM V.Sub.', activos:'Activos',
            efect_jot:'% Ef.JOT', efect_crm:'% Ef.CRM', efect_pauta:'% Ef.Pauta' }[v] || v)} />
        <Bar yAxisId="vol" dataKey="gestionables" fill="#06b6d4" radius={[4,4,0,0]} barSize={20} label={{ position:'top', fill:'#67e8f9', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="gestionables" content={ValorBarra} />
        </Bar>
        <Bar yAxisId="vol" dataKey="jot"          fill="#10b981" radius={[4,4,0,0]} barSize={20} label={{ position:'top', fill:'#6ee7b7', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="jot" content={ValorBarra} />
        </Bar>
        <Bar yAxisId="vol" dataKey="crm"          fill="#3b82f6" radius={[4,4,0,0]} barSize={20} label={{ position:'top', fill:'#93c5fd', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="crm" content={ValorBarra} />
        </Bar>
        <Bar yAxisId="vol" dataKey="activos"      fill="#f59e0b" radius={[4,4,0,0]} barSize={20} label={{ position:'top', fill:'#fde68a', fontSize:8, fontWeight:900 }} >
          <LabelList dataKey="activos" content={ValorBarra} />
        </Bar>
        <Line yAxisId="pct" type="monotone" dataKey="efect_jot"   stroke="#10b981" strokeWidth={2.5} dot={{ r:4, fill:'#10b981', strokeWidth:0 }}>
          <LabelList dataKey="efect_jot"   position="top" style={{ fontSize:8, fill:'#10b981', fontWeight:800 }} formatter={v => v>0?`${v}%`:''} />
        </Line>
        <Line yAxisId="pct" type="monotone" dataKey="efect_crm"   stroke="#3b82f6" strokeWidth={2.5} dot={{ r:4, fill:'#3b82f6', strokeWidth:0 }} strokeDasharray="5 3">
          <LabelList dataKey="efect_crm"   position="top" style={{ fontSize:8, fill:'#3b82f6', fontWeight:800 }} formatter={v => v>0?`${v}%`:''} />
        </Line>
        <Line yAxisId="pct" type="monotone" dataKey="efect_pauta" stroke="#f59e0b" strokeWidth={2.5} dot={{ r:4, fill:'#f59e0b', strokeWidth:0 }} strokeDasharray="2 2">
          <LabelList dataKey="efect_pauta" position="top" style={{ fontSize:8, fill:'#f59e0b', fontWeight:800 }} formatter={v => v>0?`${v}%`:''} />
        </Line>
      </ComposedChart>
    </ResponsiveContainer>
  );

  return (
    <div className="min-h-screen bg-slate-100 p-6 font-['Inter',_sans-serif] text-slate-900">

      <EstilosCarga />
      <BarraCarga activa={cargandoVisible} color="#2563eb" />

      {/* Alertas flotantes */}
      <div className="fixed top-5 right-5 z-50 flex flex-col gap-2">
        {alertas.map(alerta => (
          <div key={alerta.id} className={`${alerta.color} text-white px-6 py-4 rounded-2xl shadow-2xl text-[11px] font-black tracking-wider animate-in slide-in-from-right-5 duration-300 border max-w-sm uppercase`}>{alerta.mensaje}</div>
        ))}
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-3">
        <div>
          <h1 className="text-2xl font-black text-slate-800 tracking-tight flex items-center gap-2 uppercase">
            <span className="text-white px-2.5 py-1 rounded-lg italic text-lg font-black shadow-lg" style={{background:'linear-gradient(135deg,#2563eb,#1d4ed8)'}}>REV</span>
            SISTEMA DE INDICADORES
          </h1>
          <p className="text-[9px] text-slate-400 font-bold uppercase tracking-widest mt-0.5 ml-0.5">{empresa} · Netlife · Análisis en tiempo real</p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          {/* Botón FORZAR REFRESH — limpia caché del servidor y re-consulta */}
          <button
            onClick={forzarRefresh}
            disabled={refreshing}
            title="Refresca los datos (limpia el caché del servidor y vuelve a consultar). Úsalo si la información se queda cargando o desactualizada."
            className={`flex-none px-4 py-2 text-[9px] font-black rounded-xl uppercase tracking-wide whitespace-nowrap flex items-center gap-1.5 transition-all duration-200 border ${refreshing ? 'bg-slate-200 text-slate-400 border-slate-200 cursor-not-allowed' : 'text-white border-transparent shadow-lg hover:scale-[1.02]'}`}
            style={refreshing ? {} : { background: 'linear-gradient(135deg,#2563eb,#1d4ed8)' }}
          >
            <span className={`text-[11px] ${refreshing ? 'animate-spin inline-block' : ''}`}>🔄</span>
            {refreshing ? 'ACTUALIZANDO…' : 'FORZAR REFRESH'}
          </button>
          <div className="flex gap-1 bg-slate-100/80 backdrop-blur-sm p-1 rounded-2xl border border-slate-200 shadow-inner overflow-x-auto">
            {[
              { id:'GENERAL',    icon:'📊', label:'REPORTE D-1',  grad:'linear-gradient(135deg,#0F172A,#1e293b)' },
              { id:'MONITOREO',  icon:'⏱️', label:'MONITOREO',    grad:'linear-gradient(135deg,#2563eb,#1d4ed8)' },
              { id:'REPORTE180', icon:'🔭', label:'REPORTE 180°', grad:'linear-gradient(135deg,#d97706,#b45309)' },
              { id:'CONSULTA',   icon:'📥', label:'CONSULTA',     grad:'linear-gradient(135deg,#1A3A6E,#1e3a8a)' },
              { id:'EFECTIVIDAD',icon:'🎯', label:'EFECTIVIDAD DIARIA', grad:'linear-gradient(135deg,#047857,#065f46)' },
            ].map(tab => (
              <button key={tab.id} onClick={() => setTabActiva(tab.id)}
                style={tabActiva === tab.id ? { background: tab.grad } : {}}
                className={`flex-none px-4 py-2 text-[9px] font-black rounded-xl transition-all duration-200 uppercase tracking-wide whitespace-nowrap flex items-center gap-1.5 ${tabActiva === tab.id ? 'text-white shadow-lg scale-[1.02]' : 'text-slate-500 hover:bg-white hover:text-slate-700 hover:shadow-sm'}`}>
                <span className="text-[11px]">{tab.icon}</span>{tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {tabActiva === "GENERAL" ? (
        <div className="animate-in fade-in duration-500">
          {dashboardError && (
            <div role="alert" className="mb-4 flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">
              <span>No se pudieron cargar los indicadores: {dashboardError}</span>
              <button type="button" onClick={() => fetchDashboard()} className="shrink-0 rounded-lg bg-red-600 px-3 py-2 text-[10px] font-black uppercase text-white">Reintentar</button>
            </div>
          )}
          {/* Panel de filtros */}
          <div className="relative z-30 bg-white/80 backdrop-blur-sm rounded-2xl shadow-sm mb-8 overflow-visible border border-slate-200/80" style={{boxShadow:'0 1px 3px rgba(0,0,0,.06),0 4px 16px rgba(37,99,235,.04)'}}>
            <div className="p-6 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-9 gap-4 items-end">
              <div className="lg:col-span-2 flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">PERÍODO DE CONSULTA</label>
                <div className="flex bg-white border border-slate-300 rounded-2xl p-1.5 shadow-inner">
                  <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                    value={filtros.fechaDesde} onChange={e => updateFiltro('fechaDesde', e.target.value)} />
                  <div className="text-slate-400 px-2 font-black self-center">-</div>
                  <input type="date" className="bg-transparent text-slate-800 text-center text-[11px] font-bold outline-none w-full"
                    value={filtros.fechaHasta} onChange={e => updateFiltro('fechaHasta', e.target.value)} />
                </div>
              </div>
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
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">ASESOR</label>
                <MultiSelectCanal
                  value={filtros.asesor}
                  onChange={vals => updateFiltro('asesor', vals)}
                  options={nombresAsesores.map(a => a.nombre_grupo)}
                  accentColor="slate"
                  placeholder="TODOS LOS ASESORES"
                  searchable
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">SUPERVISOR</label>
                <select className={selectCls} value={filtros.supervisor} onChange={e => updateFiltro('supervisor', e.target.value)}>
                  <option value="">TODOS</option>
                  {[...new Set((allSupervisores || []).map(s => s.nombre_grupo).filter(n => n && n !== 'SIN ASIGNAR'))].sort().map((nombre, i) => (
                    <option key={i} value={nombre}>{nombre}</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">ETAPA CRM</label>
                <MultiSelectCanal
                  value={filtros.etapaCRM}
                  onChange={vals => updateFiltro('etapaCRM', vals)}
                  options={data.etapasCRM || []}
                  accentColor="slate"
                  placeholder="TODAS LAS ETAPAS"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">NETLIFE</label>
                <select className={selectCls} value={filtros.estadoNetlife} onChange={e => updateFiltro('estadoNetlife', e.target.value)}>
                  <option value="">TODOS</option>
                  <option value="ACTIVO">ACTIVO</option>
                  <option value="RECHAZADO">RECHAZADO</option>
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">ETAPA JOTFORM</label>
                <select className={selectCls} value={filtros.etapaJotform} onChange={e => updateFiltro('etapaJotform', e.target.value)}>
                  <option value="">TODAS</option>
                  {ETAPAS_JOTFORM.map((etapa, i) => <option key={i} value={etapa}>{etapa}</option>)}
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">REGULARIZACIÓN</label>
                <select className={selectCls} value={filtros.estadoRegularizacion} onChange={e => updateFiltro('estadoRegularizacion', e.target.value)}>
                  <option value="">TODOS</option>
                  <option value="POR REGULARIZAR">POR REGULARIZAR</option>
                  <option value="REGULARIZADO">REGULARIZADO</option>
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">⚙️ GESTIONABLES</label>
                <select className={selectCls} value={filtros.gestionables || ''} onChange={e => updateFiltro('gestionables', e.target.value)}>
                  <option value="">TODOS</option>
                  <option value="si">SOLO GESTIONABLES</option>
                  <option value="no">NO GESTIONABLES</option>
                </select>
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">📡 CAMPAÑA/ORIGEN</label>
                {/* Lista las agrupaciones fijas (ARTS, VIDIKA...) MÁS todos los
                    orígenes reales presentes en la data. Antes solo mostraba
                    las 6 agrupaciones hardcodeadas. */}
                <MultiSelectCanal
                  value={filtros.canal}
                  onChange={vals => updateFiltro('canal', vals)}
                  options={[...new Set([
                    ...(esPipelineWebhook ? [] : ORIGENES_INICIALES_NOVONET),
                    ...(data.canales || []),
                    ...(data.origenes || []).map(o => o.trim().replace(/\s+/g, ' ')),
                  ])]}
                  accentColor="blue"
                />
              </div>
              <div className="flex flex-col gap-2">
                <label className="text-[9px] font-black text-slate-900 italic uppercase">🔎 ID BITRIX</label>
                <input
                  type="text"
                  placeholder="Ej: 12345"
                  className="bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-400 transition-colors w-full"
                  value={filtros.idBitrix}
                  onChange={(e) => updateFiltro("idBitrix", e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { setFiltrosAplicados(filtros); fetchDashboard(filtros); } }}
                />
              </div>
              <button onClick={() => { registrarFiltrosModulo('INDICADORES', filtros, `Indicadores ${empresa}`, empresa); setFiltrosAplicados(filtros); fetchDashboard(filtros); }} data-audit-manual="true" disabled={loading} aria-busy={loading} className="bg-blue-600 hover:bg-blue-500 disabled:opacity-70 disabled:cursor-wait text-white h-[42px] rounded-xl text-[10px] font-black shadow-lg shadow-blue-900/20 transition-all active:scale-95 uppercase">{loading ? "CARGANDO..." : "APLICAR FILTROS"}</button>
              <button onClick={generarInforme360} className="bg-slate-800 hover:bg-slate-700 text-white h-[42px] rounded-xl text-[10px] font-black shadow-lg transition-all active:scale-95 uppercase flex items-center justify-center gap-1.5">
                <span>📄</span> Informe 360°
              </button>
            </div>
          </div>

          {/* ── Zona de datos: se atenúa mientras llega la respuesta nueva ──
              Los filtros quedan FUERA de este bloque a propósito, para que se
              puedan seguir tocando mientras carga. */}
          <div
            className={`fc-datos ${cargandoVisible ? 'fc-datos--stale' : ''}`}
            aria-busy={cargandoVisible}
          >

          {/* KPIs Mini — plegable (componente compartido). Plegado no se dibuja ninguna tarjeta. */}
          <SeccionPlegable id="kpis" empresa={empresa} titulo="Indicadores clave" contador={24} claseCuerpo="px-4 pb-4">
          <div className="grid grid-cols-2 md:grid-cols-5 lg:grid-cols-10 gap-3">
            {/* ──────────────────────────────────────────────────────────────
                ORDEN Y ETIQUETAS definidos por gerencia.
                Fuente: "Copia de INFORMACION COMERCIAL PARA ERP AGOSTO.xlsx",
                hoja "visual comercial ERP", filas 5-9.

                FILA 1 — Comercial (leads → efectividad → ingresos)
                FILA 2 — Activaciones y calidad
               ────────────────────────────────────────────────────────────── */}
            {/* Metas MENSUALES CONSTANTES — ver METAS_COMERCIALES arriba.
                No se prorratean por fecha: gerencia las quiere fijas. */}
            <KpiMini index={0} label="Leads Totales"        meta={METAS_COMERCIALES.leadsTotales}    real={stats.leadsGestionables}                color="border-l-emerald-500" tooltip={TIP.leadsTotales} />
            <KpiMini index={1} label="Gestionables"         meta={METAS_COMERCIALES.gestionables}    real={stats.gestionables}                     color="border-l-violet-500" tooltip={TIP.gestionables} />
            <KpiMini index={2} label="% Leads Gestionables"   meta={METAS_COMERCIALES.pctGestionables} real={`${stats.pctGestionablesVsTotales}%`}   color="border-l-fuchsia-500" tooltip={TIP.pctGestionablesVsTotales} />
            <KpiMini index={3} label="JOT / Leads Tot." meta={METAS_COMERCIALES.efectVsLeads}    real={`${stats.efectividadVsLeadsTotales}%`}  color="border-l-indigo-600" tooltip={TIP.efectividadVsLeadsTotales} />
            <KpiMini index={4} label="Efectividad"   meta={METAS_COMERCIALES.efectVsGestion}  real={`${stats.efectividad}%`}                color="border-l-purple-500" tooltip={TIP.efectividad} />
            <KpiMini index={20} label="Efectividad efectiva" value={`${stats.efectividadEfectiva}%`} color="border-l-emerald-500" tooltip={TIP.efectividadEfectiva} />
            <KpiMini index={21} label="Efectividad ácida" value={`${stats.efectividadAcida}%`} color="border-l-rose-600" tooltip={TIP.efectividadAcida} />
            {/* invertido: en descarte, menos es mejor (verde si está en la meta o por debajo). */}
            <KpiMini index={5} label="Descarte %"           meta={METAS_COMERCIALES.descarte}        real={`${stats.descartePorc}%`}               color="border-l-rose-500" tooltip={TIP.descarte} invertido />
            <KpiMini index={6} label="Ingresos CRM"         meta={METAS_COMERCIALES.ingresosCRM}     real={stats.ingresosCRM}                      color="border-l-blue-500" tooltip={TIP.ventasCRM} />
            <KpiMini index={7} label="Ingresos CRM día"     meta={METAS_COMERCIALES.ingresosCRMDia}  real={stats.ventasDelDia}                     color="border-l-green-600" tooltip={TIP.ventasDelDia} />
            {/* PENDIENTE BACKEND: ventas_dia_form devuelve hoy el mismo valor que
                ventas_del_dia (indicadores.controller.js:830-831). Debe ser
                ingresos Jotform del día SIN exigir que el lead se creara ese día. */}
            <KpiMini index={8} label="Ingresos Jot día"     meta={METAS_COMERCIALES.ingresosJotDia}  real={stats.ventasDiaForm}                    color="border-l-orange-500" tooltip={TIP.ventasDiaForm} />
            <KpiMini index={9} label="Ingresos Jot Seg."    meta={METAS_COMERCIALES.ingresosJotSeg}  real={stats.ventaSeguimiento}                 color="border-l-amber-500" tooltip={TIP.ventaSeguimiento} />
            <KpiMini index={10} label="Ingresos Tot. Jot"   meta={METAS_COMERCIALES.ingresosTotJot}  real={stats.ingresosJotform}                  color="border-l-emerald-500" tooltip={TIP.ingresosReales} />
            <KpiMini index={19} label="Ingresos Jot Efectivo" value={stats.ingresosJotEfectivo} color="border-l-lime-500" tooltip={TIP.ingresosJotEfectivo} />
            <KpiMini index={22} label="Ingresos Jot Ácido" value={stats.ingresosJotAcido} color="border-l-red-600" tooltip={TIP.ingresosJotAcido} />

            {/* FILA 2 — Activaciones y calidad */}
            <KpiMini index={11} label="Activas Mes"     meta={METAS_COMERCIALES.activasMes}      real={stats.activaMes}               color="border-l-emerald-500" tooltip={TIP.activaMes} />
            <KpiMini index={12} label="Activas Backlog" meta={METAS_COMERCIALES.activasBacklog}  real={stats.backlog}                 color="border-l-cyan-500" tooltip={TIP.backlog} />
            <KpiMini index={13} label="Activas Total"   meta={METAS_COMERCIALES.activasTotal}    real={stats.activas}                 color="border-l-teal-500" tooltip={TIP.activasTotal} />
            <KpiMini index={14} label="Tasa Inst."      meta={METAS_COMERCIALES.tasaInstalacion} real={`${stats.tasaInstalacion}%`}   color="border-l-cyan-500" tooltip={TIP.tasaInstalacion} />
            <KpiMini index={15} label="Tarjeta %"       meta={METAS_COMERCIALES.tarjeta}         real={`${stats.tarjetaCredito}%`}    color="border-l-amber-500" tooltip={TIP.tarjeta} />
            <KpiMini index={16} label="3ra Edad %"      meta={METAS_COMERCIALES.terceraEdad}     real={`${stats.terceraEdad}%`}       color="border-l-pink-500" tooltip={TIP.terceraEdad} />
            <KpiMini index={17} label="3ra Edad Proyectada" meta={METAS_COMERCIALES.terceraEdad} real={`${stats.terceraEdadProyectada}%`} color="border-l-fuchsia-500" tooltip={TIP.terceraEdadProyectada} />
            <KpiMini index={18} label="% Planes ≤600 Mbps" meta={METAS_COMERCIALES.planesHasta600} real={`${stats.planesHasta600}%`} color="border-l-lime-500" tooltip={TIP.planesHasta600} />
            <KpiMini index={18} label="Por Regularizar" value={stats.regularizar}                                                     color="border-l-pink-500" tooltip={TIP.porRegularizar} />
          </div>
          </SeccionPlegable>

          {/* Tarjetas Etapas Jotform — plegable. El aviso de filtro activo queda
              visible en la barra aunque la sección esté plegada. */}
          <SeccionPlegable
            id="etapas-jotform"
            empresa={empresa}
            titulo="Etapas Jotform"
            contador={`${(data.estadosNetlife || []).length} ETAPAS`}
            extra={filtros.etapaJotform && (
              <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-[8px] font-black uppercase whitespace-nowrap">
                FILTRO ACTIVO: {filtros.etapaJotform}
                <button onClick={() => updateFiltro('etapaJotform', '')} className="ml-1 text-blue-400 hover:text-red-500">✕</button>
              </span>
            )}
          >
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
              {(data.estadosNetlife || []).map((e, i) => (
                <div
                  key={i}
                  onClick={() => handleClickTarjetaJotform(e.estado)}
                  className={`px-3 py-3 rounded-xl flex justify-between items-center shadow-sm cursor-pointer transition-all border hover:scale-105 active:scale-95 ${
                    filtros.etapaJotform === e.estado
                      ? 'bg-blue-50 border-blue-400 shadow-blue-100'
                      : 'bg-white border-slate-100 hover:border-blue-300'
                  }`}
                >
                  <span className="text-[10px] font-bold text-slate-600 uppercase leading-tight pr-2">{e.estado}</span>
                  <span className={`text-sm font-black px-2 py-1 rounded-lg shrink-0 ${
                    filtros.etapaJotform === e.estado ? 'text-white bg-blue-500' : 'text-blue-600 bg-blue-50'
                  }`}>{e.total}</span>
                </div>
              ))}
              {(data.estadosNetlife || []).length === 0 && (
                <div className="col-span-full text-center text-slate-400 text-[10px] py-6 uppercase">SIN DATOS PARA EL PERÍODO SELECCIONADO</div>
              )}
            </div>
          </SeccionPlegable>

          {/* Gráficas */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
            {/* ── NUEVO: activaciones reales por j_fecha_activacion_netlife ── */}
            <ExpandableChart title={`ACTIVACIONES NETLIFE POR DÍA — TOTAL: ${totalActivacionesDia}`} className="flex flex-col bg-white p-6 rounded-2xl border border-violet-200 shadow-md" modalHeight={580}>
              <h3 className="text-[10px] font-black text-violet-600 mb-4 italic tracking-widest flex items-center gap-2 flex-wrap uppercase">
                <span className="w-2 h-2 bg-violet-500 rounded-full animate-pulse shrink-0"></span>
                ACTIVACIONES POR FECHA DE ACTIVACIÓN NETLIFE
                <span className="ml-2 bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full text-[8px] font-black">TOTAL: {totalActivacionesDia}</span>
                <span className="ml-auto flex items-center gap-2 text-[9px] text-slate-400 font-bold not-italic">
                  <span className="flex items-center gap-1"><span className="w-3 h-2 bg-violet-500 rounded inline-block"></span> ACTIVACIONES</span>
                </span>
              </h3>
              <p className="text-[8px] text-slate-400 font-bold mb-3 uppercase tracking-wider">
                Fecha usada: <span className="text-violet-600">j_fecha_activacion_netlife</span> — independiente de los KPIs existentes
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
                    className="px-3 py-[7px] bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-lg text-[9px] font-black uppercase tracking-wider transition-colors"
                  >
                    LIMPIAR
                  </button>
                )}
              </div>

              {/* mt-auto: la gráfica se pega al fondo de la tarjeta para que las dos
                  gráficas de la fila queden al mismo ras (2026-12-17). */}
              <div className="mt-auto"><ChartArea h={260}><GraficoActivacionesDia /></ChartArea></div>
            </ExpandableChart>

            <ExpandableChart title={`PRODUCCIÓN POR DÍA (CERRADOS) — TOTAL: ${totalBarrasDia}`} className="flex flex-col bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={580}>
              <h3 className="text-[10px] font-black text-emerald-600 mb-4 italic tracking-widest flex items-center gap-2 flex-wrap uppercase">
                <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse shrink-0"></span>
                PRODUCCIÓN POR DÍA (CERRADOS)
                <span className="ml-2 bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full text-[8px] font-black">TOTAL: {totalBarrasDia}</span>
                <span className="ml-auto flex items-center gap-2 text-[9px] text-slate-400 font-bold not-italic flex-wrap">
                  <span className="flex items-center gap-1"><span className="w-3 h-2 bg-emerald-500 rounded inline-block"></span> OK</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-2 bg-amber-500 rounded inline-block"></span> CERCA</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-2 bg-red-500 rounded inline-block"></span> BAJO</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-2 bg-blue-400 rounded inline-block"></span> ACTIVOS</span>
                  <span className="flex items-center gap-1"><span className="w-4 border-t-2 border-dashed border-yellow-400 inline-block"></span> META {META_DIA}</span>
                </span>
              </h3>
              <div className="flex gap-3 mb-3 text-[8px] font-black">
                <div className="flex items-center gap-1 text-emerald-400"><span className="w-2 h-2 rounded-full bg-emerald-500"></span> {dataBarrasConSemaforo.filter(d => d._cumple).length} DÍAS OK</div>
                <div className="flex items-center gap-1 text-amber-400"><span className="w-2 h-2 rounded-full bg-amber-500"></span> {dataBarrasConSemaforo.filter(d => !d._cumple && d._pct >= 0.8).length} CERCA</div>
                <div className="flex items-center gap-1 text-red-400"><span className="w-2 h-2 rounded-full bg-red-500"></span> {dataBarrasConSemaforo.filter(d => d._pct < 0.8 && Number(d.total) > 0).length} BAJO META</div>
                {diaFiltrado && (
                  <button onClick={() => setDiaFiltrado(null)} className="ml-auto text-white bg-blue-600 px-2 py-0.5 rounded-full flex items-center gap-1">
                    DÍA {diaFiltrado} ✕
                  </button>
                )}
              </div>
              {/* mt-auto: la gráfica se pega al fondo de la tarjeta para que las dos
                  gráficas de la fila queden al mismo ras (2026-12-17). */}
              <div className="mt-auto"><ChartArea h={260}><GraficoBarrasDia /></ChartArea></div>
            </ExpandableChart>

            <ExpandableChart title={`EMBUDO DE CONVERSIÓN — TOTAL: ${totalBaseEmbudo}`} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={580}>
              <h3 className="text-[10px] font-black text-emerald-600 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
                <span className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></span>
                EMBUDO DE CONVERSIÓN
                <span className="ml-2 bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded-full text-[8px] font-black">TOTAL: {totalBaseEmbudo}</span>
              </h3>
              <ChartArea h={300}><GraficoEmbudo /></ChartArea>
            </ExpandableChart>

            <ExpandableChart title={`PLANES POR CATEGORÍA — ${empresa}`} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={580}>
              <h3 className="text-[10px] font-black text-violet-600 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
                <span className="w-2 h-2 bg-violet-500 rounded-full animate-pulse"></span>
                PLANES POR CATEGORÍA — INGRESADOS / ACTIVOS
              </h3>
              <p className="text-[8px] font-bold text-slate-400 mb-2 uppercase">VELOCIDAD = RANGO DE REFERENCIA FIJO POR CATEGORÍA, NO POR VENTA INDIVIDUAL. % = PARTICIPACIÓN SOBRE EL TOTAL DE PLANES (SERV. ADICIONALES SOBRE EL MISMO TOTAL).</p>
              <TablaPlanesPorCategoriaDash />
            </ExpandableChart>
          </div>

          {/* Secciones plegables (2026-12-17): plegadas no se dibujan. */}
          <SeccionPlegable
            id="origenes-etapas"
            empresa={empresa}
            titulo="Leads por origen y etapa"
            contador={`${numOrigenes} ORÍGENES`}
            conMarco={false}
          >
            <TablaOrigenesEtapas filas={data.origenesEtapasDia} periodo={data.periodoOrigenes} loading={loading} />
          </SeccionPlegable>
          {/* Tablas */}
          {/* Tablas con la estructura pedida por gerencia (Excel dato.xlsx).
              Las viejas (HorizontalTable) siguen en el código y las usa Velsa. */}
          <SeccionPlegable
            id="kpi-supervisor"
            empresa={empresa}
            titulo="KPI por supervisor"
            contador={`${(kpiComercial.supervisores || []).length} REGISTROS`}
            conMarco={false}
          >
            <TablaKpiComercial
              titulo="KPI POR SUPERVISOR"
              filas={kpiComercial.supervisores}
              total={kpiComercial.total}
              contexto={kpiComercial}
            />
          </SeccionPlegable>
          <SeccionPlegable
            id="kpi-asesor"
            empresa={empresa}
            titulo="KPI por asesor"
            contador={`${(kpiComercial.asesores || []).length} REGISTROS`}
            conMarco={false}
          >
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
              title={diaFiltrado ? `DETALLE BASE CRM — DÍA ${diaFiltrado} FILTRADO (${dataCRMFiltrada.length} registros)` : "DETALLE BASE CRM"}
              data={dataCRMFiltrada}
              onDownload={() => descargarExcel("CRM")}
              color="bg-slate-600"
              extraAction={puedeVerDetalleCRMMaster ? (
                <button onClick={abrirConsultaMasterCRM} className="bg-violet-500/80 hover:bg-violet-500 px-3 py-1 rounded-lg text-[9px] font-black uppercase transition-all border border-white/20">
                  CONSULTA MASTER
                </button>
              ) : null}
              filtroBadge={diaFiltrado ? <button onClick={() => setDiaFiltrado(null)} className="text-[8px] bg-white/20 px-2 py-0.5 rounded-full font-black ml-2">DÍA {diaFiltrado} ✕ LIMPIAR</button> : null}
            />
            <DataVisor title="DETALLE BASE JOTFORM (NETLIFE)" data={data.dataNetlife} onDownload={() => descargarExcel("JOTFORM")} color="bg-blue-600" />
          </div>

          {consultaMasterCRM.abierta && (
            <div className="fixed inset-0 z-[100] bg-slate-950/70 backdrop-blur-sm p-4 md:p-8 flex items-center justify-center" onClick={() => setConsultaMasterCRM(prev => ({ ...prev, abierta: false }))}>
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-[96vw] h-[88vh] flex flex-col overflow-hidden" onClick={event => event.stopPropagation()}>
                <div className="bg-violet-700 text-white px-5 py-4 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-black uppercase tracking-widest">Consulta Master — Detalle Base CRM</h3>
                    <p className="text-[9px] font-bold text-violet-200 mt-1">NOVONET + VELSA · {filtrosAplicados.fechaDesde} al {filtrosAplicados.fechaHasta}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!consultaMasterCRM.loading && consultaMasterCRM.rows.length > 0 && (
                      <button onClick={descargarConsultaMasterCRM} className="bg-emerald-500 hover:bg-emerald-400 px-4 py-2 rounded-lg text-[9px] font-black uppercase transition-all">
                        ↓ EXPORTAR EXCEL ({consultaMasterCRM.rows.length.toLocaleString()})
                      </button>
                    )}
                    <button onClick={() => setConsultaMasterCRM(prev => ({ ...prev, abierta: false }))} className="bg-white/15 hover:bg-white/25 w-9 h-9 rounded-lg font-black" aria-label="Cerrar consulta master">×</button>
                  </div>
                </div>
                <div className="flex-1 overflow-auto">
                  {consultaMasterCRM.loading ? (
                    <div className="h-full flex items-center justify-center text-sm font-black text-violet-700 uppercase">Consultando ambas empresas...</div>
                  ) : consultaMasterCRM.error ? (
                    <div className="m-6 rounded-xl bg-red-50 border border-red-200 p-5 text-sm font-bold text-red-700">{consultaMasterCRM.error}</div>
                  ) : consultaMasterCRM.rows.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-sm font-bold text-slate-400">No se encontraron registros para el período seleccionado.</div>
                  ) : (
                    <table className="w-full text-[8px] font-mono whitespace-nowrap">
                      <thead className="sticky top-0 z-10 bg-slate-900 text-white">
                        <tr>{Object.keys(consultaMasterCRM.rows[0]).map(col => <th key={col} className="px-3 py-2 text-left font-black border-r border-slate-700">{col}</th>)}</tr>
                      </thead>
                      <tbody>
                        {consultaMasterCRM.rows.map((row, index) => (
                          <tr key={`${row.EMPRESA}-${row.ID_CRM}-${index}`} className={index % 2 ? 'bg-slate-50' : 'bg-white'}>
                            {Object.keys(consultaMasterCRM.rows[0]).map(col => <td key={col} className="px-3 py-1.5 border-r border-slate-100 max-w-[220px] truncate">{row[col] == null ? '—' : String(row[col])}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          </div>{/* ── fin zona de datos ── */}
        </div>

      ) : tabActiva === "MONITOREO" ? (
        <div className="animate-in slide-in-from-right-5 duration-500 space-y-6">
          <div className="bg-emerald-600 text-white p-5 rounded-2xl flex justify-between items-center shadow-xl border-b-4 border-emerald-700">
            <div>
              <h2 className="text-lg font-black italic tracking-tighter flex items-center gap-2 uppercase">
                <span className="relative flex h-3 w-3"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span></span>
                MONITOREO DE GESTIÓN EN VIVO
              </h2>
              <p className="text-[9px] font-bold text-emerald-300 tracking-[0.2em] uppercase">
                SOLO LO CREADO HOY {getFechaHoyEcuador()} · META DIARIA = MENSUAL ÷ {diasOperativosDelMes(getFechaHoyEcuador())} DÍAS OPERATIVOS
              </p>
            </div>
            <button onClick={() => fetchKpiDiario()} className="bg-white/10 hover:bg-white/20 px-6 py-2 rounded-xl text-[10px] font-black backdrop-blur-sm transition-all border border-white/20 uppercase">{loading ? "ACTUALIZANDO..." : "FORZAR RECARGA"}</button>
          </div>

          {/* Las dos gráficas de gestionables vs ingresos se retiraron por
              pedido de gerencia. Solo quedan las tablas del día. */}

          <TablaKpiComercial
            titulo="CONTROL OPERATIVO: SUPERVISORES"
            filas={kpiDiario.supervisores}
            total={kpiDiario.total}
            contexto={kpiDiario}
            divisorMeta={diasOperativosDelMes(getFechaHoyEcuador())}
          />
          <TablaKpiComercial
            titulo="CONTROL OPERATIVO: ASESORES"
            filas={kpiDiario.asesores}
            total={kpiDiario.total}
            contexto={kpiDiario}
            agrupado={true}
            divisorMeta={diasOperativosDelMes(getFechaHoyEcuador())}
          />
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
          nombresAsesores={nombresAsesores.map(a => a.nombre_grupo).filter(Boolean)}
          filtrosAplicados={filtrosAplicados180}
          error={error180}
          apiBase={apiBase}
          empresa={empresa}
        />
      ) : tabActiva === "EFECTIVIDAD" ? (
        <EfectividadDiaria empresa="novonet" />
      ) : (
        <ConsultaDescargaNovonet apiBase={apiBase} empresa={empresa} />
      )}
    </div>
  );
}

// ======================================================
// CONSULTA Y DESCARGA — NOVONET
// ======================================================
const COLUMNAS_NOVONET = [
  { header: 'FECHA DE CARGA A JOT',                    field: 'created_at' },
  { header: 'ID NEGOCIACIÓN',                           field: 'id_bitrix' },
  { header: 'CODIGO EJECUTIVO',                         field: 'codigo_asesor' },
  { header: 'NOMBRE COMPLETO ASESOR',                    field: 'nombre_completo_asesor' },
  { header: 'PLAN. CASA',                               field: 'plan_casa' },
  { header: 'PLAN. PROFESIONAL.',                       field: 'plan_profesional' },
  { header: 'PLAN PYME',                                field: 'plan_pyme' },
  { header: 'PLAN HOGAR ADULTO MAYOR',                  field: 'plan_hogar_adulto_mayor' },
  { header: 'PLAN GAMER',                               field: 'plan_gamer' },
  { header: 'APLICA DESCUENTO (3ERA EDAD O CONADIS)',   field: 'descuento_3era_edad' },
  { header: 'ADICIONAL',                                field: 'servicio_empaquetado' },
  { header: 'LOGIN',                                    field: 'login_netlife' },
  { header: 'ESTADO DE NETLIFE',                        field: 'estatus_netlife' },
  { header: 'FORMA DE PAGO',                            field: 'forma_pago' },
  { header: 'FECHA DE INGRESO A TELCOS',                field: 'fecha_ingreso_telcos' },
  { header: 'FECHA DE ASIGNACIÓN EN TELCOS',            field: null },
  { header: 'FECHA DE ACTIVACIÓN EN TELCOS',            field: 'fecha_activacion' },
  { header: 'PROVINCIA',                                field: 'provincia' },
  { header: 'CIUDAD',                                   field: 'ciudad' },
  { header: 'OBSERVACIÓN DE LA VENTA',                  field: 'nombre_empresa' },
  { header: 'ESTADO DE REGULARIZACIÓN',                 field: 'estado_regularizacion' },
  { header: 'DETALLE DE REGULARIZACIÓN',                field: 'novedades_atc' },
  { header: 'COBRO TC CLIENTE',                         field: null },
];

const COLUMNAS_CONSULTA_NOVONET = [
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

function ConsultaDescargaNovonet({ apiBase = '/api/indicadores', empresa = 'NOVONET' }) {
  const hoy = new Date().toISOString().split('T')[0];
  const [fechaDesde, setFechaDesde] = useState(hoy);
  const [fechaHasta, setFechaHasta] = useState(hoy);
  const [fechaActivacionDesde, setFechaActivacionDesde] = useState('');
  const [fechaActivacionHasta, setFechaActivacionHasta] = useState('');
  const [asesor,       setAsesor]       = useState('');
  const [loginNetlife, setLoginNetlife] = useState('');
  const [idBitrix,     setIdBitrix]     = useState('');
  const [busquedaGeneral, setBusquedaGeneral] = useState('');
  const [loading,    setLoading]    = useState(false);
  const [rows,       setRows]       = useState(null);
  const [error,      setError]      = useState(null);
  // Guarda con qué término se ejecutó la última consulta, para poder
  // mostrar "Buscando: ..." aunque el usuario siga editando el input.
  const [busquedaAplicada, setBusquedaAplicada] = useState('');
  const [modoMaster, setModoMaster] = useState(false);
  const perfilConsulta = useMemo(() => {
    try {
      return String(JSON.parse(localStorage.getItem('userProfile') || '{}').perfil || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .trim().replace(/\s+/g, ' ').toUpperCase();
    } catch { return ''; }
  }, []);
  const puedeConsultaMaster = perfilConsulta === 'ADMIN'
    || perfilConsulta === 'DATOS'
    || /^ADMINISTRADOR(?:A)?(?:[ _-].*)?$/.test(perfilConsulta)
    || /^GEREN(?:CIA|TE|TA|CIAL)(?:[ _-].*)?$/.test(perfilConsulta)
    || /^ANALISTA(?:[ _-].*)?$/.test(perfilConsulta);

  const consultar = async (master = false) => {
    if (fechaActivacionDesde && fechaActivacionHasta && fechaActivacionDesde > fechaActivacionHasta) {
      setError('La fecha inicial de activación no puede ser posterior a la fecha final.');
      return;
    }
    setLoading(true); setError(null); setRows(null);
    try {
      const params = new URLSearchParams({ fechaDesde, fechaHasta });
      if (fechaActivacionDesde) params.set('fechaActivacionDesde', fechaActivacionDesde);
      if (fechaActivacionHasta) params.set('fechaActivacionHasta', fechaActivacionHasta);
      if (asesor.trim())       params.set('asesor', asesor.trim());
      if (loginNetlife.trim()) params.set('loginNetlife', loginNetlife.trim());
      if (idBitrix.trim())     params.set('idBitrix', idBitrix.trim());
      if (busquedaGeneral.trim()) params.set('busquedaGeneral', busquedaGeneral.trim());
      setBusquedaAplicada(busquedaGeneral.trim());
      const endpoint = master ? '/api/indicadores/consulta-master' : `${apiBase}/consulta-descarga`;
      const res    = await fetchConSesion(`${import.meta.env.VITE_API_URL}${endpoint}?${params.toString()}`);
      const result = await res.json();
      if (result.success) {
        setModoMaster(master);
        setRows(master
          ? (result.rows || [])
          : (result.rows || []).map(row => ({ ...row, DISTRIBUIDOR: row.DISTRIBUIDOR || empresa })));
      }
      else setError(result.error || 'Error al consultar');
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  };

  const descargarExcel = () => {
    if (!rows || rows.length === 0) return;
    const header = COLUMNAS_CONSULTA_NOVONET.map(c => c.header);
    const data_  = rows.map(row =>
      COLUMNAS_CONSULTA_NOVONET.map(c => {
        if (!c.field) return '';
        const v = row[c.field];
        if (v === null || v === undefined) return '';
        if (c.field.startsWith('fecha') || c.field === 'created_at') {
          try { return new Date(v).toLocaleDateString('es-EC'); } catch { return String(v); }
        }
        return v;
      })
    );
    const ws = XLSX.utils.aoa_to_sheet([header, ...data_]);
    // Ancho de columnas
    ws['!cols'] = COLUMNAS_CONSULTA_NOVONET.map(() => ({ wch: 22 }));
    // Estilo de encabezado (solo en navegadores que soportan xlsx-style)
    const wb = XLSX.utils.book_new();
    const nombreConsulta = modoMaster ? 'MASTER' : empresa;
    XLSX.utils.book_append_sheet(wb, ws, nombreConsulta);
    const sufijoActivacion = fechaActivacionDesde || fechaActivacionHasta
      ? `_Activacion_${fechaActivacionDesde || 'inicio'}_${fechaActivacionHasta || 'fin'}`
      : '';
    XLSX.writeFile(wb, `Consulta_${nombreConsulta}_${fechaDesde}_${fechaHasta}${sufijoActivacion}.xlsx`);
  };

  return (
    <div className="animate-in slide-in-from-right-5 duration-500 space-y-5">
      {/* Header panel */}
      <div className="bg-[#1A3A6E] text-white p-5 rounded-2xl flex justify-between items-center shadow-xl border-b-4 border-[#0f2550]">
        <div>
          <h2 className="text-lg font-black italic tracking-tighter flex items-center gap-2 uppercase">📥 CONSULTA Y DESCARGA — {modoMaster ? 'MASTER' : empresa}</h2>
          <p className="text-[9px] font-bold text-blue-300 tracking-[0.2em] uppercase mt-1">{modoMaster ? 'NOVONET + VELSA + SEMILLERO + VENTAENLINEA' : empresa} · Carga JOT + activación</p>
        </div>
        <div className="text-right text-[9px] text-blue-300">
          {rows !== null && <div className="text-lg font-black text-white">{rows.length.toLocaleString()} registros</div>}
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
        <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
          <div className="flex flex-wrap items-end gap-4">
            <div className="mr-1 self-center">
              <p className="text-[9px] font-black uppercase tracking-widest text-emerald-800">Fecha de activación</p>
              <p className="text-[9px] text-emerald-700">Opcional; filtra la consulta y el Excel.</p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Desde</label>
              <input type="date" value={fechaActivacionDesde} onChange={e => setFechaActivacionDesde(e.target.value)}
                className="border border-emerald-300 bg-white rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Hasta</label>
              <input type="date" value={fechaActivacionHasta} onChange={e => setFechaActivacionHasta(e.target.value)}
                className="border border-emerald-300 bg-white rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100" />
            </div>
            {(fechaActivacionDesde || fechaActivacionHasta) && (
              <button type="button" onClick={() => { setFechaActivacionDesde(''); setFechaActivacionHasta(''); }}
                className="h-[38px] px-4 rounded-xl text-[9px] font-black uppercase text-emerald-800 hover:bg-emerald-100 transition-colors">
                Limpiar activación
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Fecha Inicio (JOT)</label>
            <input type="date" value={fechaDesde} onChange={e => setFechaDesde(e.target.value)}
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Fecha Fin (JOT)</label>
            <input type="date" value={fechaHasta} onChange={e => setFechaHasta(e.target.value)}
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Asesor</label>
            <input type="text" value={asesor} onChange={e => setAsesor(e.target.value)} placeholder="Código/nombre asesor"
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 w-44" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Login Netlife</label>
            <input type="text" value={loginNetlife} onChange={e => setLoginNetlife(e.target.value)} placeholder="Login Netlife"
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 w-40" />
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">ID Bitrix</label>
            <input type="text" value={idBitrix} onChange={e => setIdBitrix(e.target.value)} placeholder="ID Bitrix"
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 w-36" />
          </div>
          {/* BÚSQUEDA GENERAL — un solo campo que busca a la vez en:
              asesor / código ejecutivo, login netlife, ID negociación (id bitrix)
              y estado de netlife. Se ubica junto al botón "Descargar Excel"
              como pidieron. Se aplica en AND con los filtros de arriba si
              también están llenos. */}
          <div className="flex flex-col gap-1">
            <label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">
              Búsqueda general
            </label>
            <input
              type="text"
              value={busquedaGeneral}
              onChange={e => setBusquedaGeneral(e.target.value)}
              placeholder="Asesor, login, ID negociación o estado"
              onKeyDown={e => { if (e.key === 'Enter') consultar(false); }}
              className="border border-slate-300 rounded-xl px-3 py-2 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 w-56"
            />
          </div>

          <button onClick={() => consultar(false)} disabled={loading}
            className="h-[42px] px-6 rounded-xl text-[10px] font-black uppercase text-white bg-[#1A3A6E] hover:bg-[#0f2550] shadow transition-all active:scale-95 disabled:opacity-60">
            {loading ? '⏳ Consultando...' : '🔍 Consultar'}
          </button>

          {puedeConsultaMaster && (
            <button onClick={() => consultar(true)} disabled={loading}
              className="h-[42px] px-6 rounded-xl text-[10px] font-black uppercase text-white bg-violet-600 hover:bg-violet-700 shadow transition-all active:scale-95 disabled:opacity-60">
              {loading ? '⏳ Consultando...' : '🌐 Consulta Master'}
            </button>
          )}

          {rows !== null && rows.length > 0 && (
            <button onClick={descargarExcel}
              className="h-[42px] px-6 rounded-xl text-[10px] font-black uppercase text-white bg-emerald-600 hover:bg-emerald-700 shadow transition-all active:scale-95 flex items-center gap-2">
              ⬇️ Descargar Excel ({rows.length.toLocaleString()} filas)
            </button>
          )}
        </div>
        {busquedaAplicada && rows !== null && (
          <p className="mt-3 text-[10px] font-bold text-blue-700 bg-blue-50 px-4 py-2 rounded-lg">
            🔎 Buscando «{busquedaAplicada}» en: Código Ejecutivo / Asesor, Login Netlife, ID Negociación y Estado de Netlife.
          </p>
        )}
        {error && <p className="mt-3 text-[10px] font-bold text-red-600 bg-red-50 px-4 py-2 rounded-lg">⚠️ {error}</p>}
      </div>


      {/* Tabla preview */}
      {rows !== null && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-100 flex justify-between items-center bg-slate-50">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#1A3A6E]">
              Vista previa — {Math.min(rows.length, 200)} de {rows.length.toLocaleString()} registros
            </span>
            <span className="text-[9px] text-slate-400">El Excel contiene todos los registros</span>
          </div>
          {rows.length === 0 ? (
            <div className="py-16 text-center text-slate-400 text-sm">No se encontraron registros para el período seleccionado.</div>
          ) : (
            <div className="overflow-auto max-h-[500px]">
              <table className="text-[8px] font-mono border-collapse w-full whitespace-nowrap">
                <thead className="sticky top-0 z-10">
                  <tr>
                    {COLUMNAS_CONSULTA_NOVONET.map((c, i) => (
                      <th key={i} className="px-3 py-2 text-left font-black uppercase tracking-widest border-b border-r border-slate-200 last:border-r-0"
                        style={{ background: '#1A3A6E', color: '#fff', minWidth: '120px', fontSize: '7px' }}>
                        {c.header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 200).map((row, ri) => (
                    <tr key={ri} className={ri % 2 === 0 ? 'bg-white' : 'bg-blue-50/40'}>
                      {COLUMNAS_CONSULTA_NOVONET.map((c, ci) => {
                        let val = c.field ? row[c.field] : '';
                        if (val !== null && val !== undefined && (c.field?.startsWith('fecha') || c.field === 'created_at')) {
                          try { val = new Date(val).toLocaleDateString('es-EC'); } catch {}
                        }
                        return (
                          <td key={ci} className="px-3 py-1.5 border-b border-r border-slate-100 last:border-r-0 text-slate-600 max-w-[200px] truncate">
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
          <div className="text-sm font-black text-slate-500">Selecciona el período y presiona "Consultar"</div>
          <div className="text-xs text-slate-400 text-center max-w-sm">Filtra por fecha de carga en JOT y, opcionalmente, por fecha de activación.</div>
        </div>
      )}
    </div>
  );
}

// ======================================================
// REPORTE 180°
// ======================================================
function Reporte180({ data, filtros, setFiltros, onFetch, loading, etapasCRM, ETAPAS_JOTFORM, nombresAsesores = [], filtrosAplicados = filtros, error = null, apiBase = '/api/indicadores', empresa = 'NOVONET' }) {
  // mapaCalor ya no viene en este payload: el mapa se pide aparte al abrirlo (2026-12-18).
  const { kpis, embudoCRM, embudoJotform, planesPorCategoria } = data;
  const METAS_BASE = { ingresos_jot: 1100, ventas_activas: 1000, ventas_servicio: 0, pct_descarte: 23, pct_efectividad: 90, pct_tercera_edad: 15 };
  const METAS = {
    ingresos_jot:     metaDinamica(METAS_BASE.ingresos_jot,     filtros.fechaDesde, filtros.fechaHasta),
    ventas_activas:   metaDinamica(METAS_BASE.ventas_activas,   filtros.fechaDesde, filtros.fechaHasta),
    ventas_servicio:  metaDinamica(METAS_BASE.ventas_servicio,  filtros.fechaDesde, filtros.fechaHasta),
    pct_descarte:     METAS_BASE.pct_descarte,
    pct_efectividad:  METAS_BASE.pct_efectividad,
    pct_tercera_edad: METAS_BASE.pct_tercera_edad,
  };
  const COLORES_EMBUDO_CRM = ['#1d4ed8','#2563eb','#3b82f6','#60a5fa','#93c5fd','#bfdbfe'];
  const COLORES_EMBUDO_JOT = ['#065f46','#047857','#059669','#10b981','#34d399','#6ee7b7'];

  const totalBaseEmbudoCRM = (embudoCRM || []).reduce((acc, item) => acc + Number(item.total || 0), 0) || 1;
  const totalBaseEmbudoJOT = (embudoJotform || []).reduce((acc, item) => acc + Number(item.total || 0), 0) || 1;

  // FIX: labels del funnel 180° también usan el payload correcto
  const CustomFunnelLabelCRM = ({ x, y, width, height, index }) => {
    if (height < 22) return null;
    const item = (embudoCRM || [])[index];
    if (!item) return null;
    const pct = ((Number(item.total) / totalBaseEmbudoCRM) * 100).toFixed(1);
    return <text x={x + width / 2} y={y + height / 2} fill="#ffffff" textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight="900">{`${item.etapa} = ${item.total} (${pct}%)`}</text>;
  };
  const CustomFunnelLabelJOT = ({ x, y, width, height, index }) => {
    if (height < 22) return null;
    const item = (embudoJotform || [])[index];
    if (!item) return null;
    const pct = ((Number(item.total) / totalBaseEmbudoJOT) * 100).toFixed(1);
    return <text x={x + width / 2} y={y + height / 2} fill="#ffffff" textAnchor="middle" dominantBaseline="middle" fontSize={9} fontWeight="900">{`${item.etapa} = ${item.total} (${pct}%)`}</text>;
  };

  // Solo actualiza el estado; la consulta se ejecuta al presionar "APLICAR FILTROS"
  const updateFiltro180 = (campo, valor) => {
    setFiltros(prev => ({ ...prev, [campo]: valor }));
  };

  const inputCls  = "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 outline-none focus:border-violet-500 transition-colors uppercase";
  const selectCls = "bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-800 outline-none appearance-none uppercase";

  const GraficoEmbudoCRM = () => (
    <div className="flex gap-4 h-full">
      <div className="flex-1 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={embudoCRM || []} margin={{top:24,right:8,left:0,bottom:64}} barCategoryGap="18%">
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9"/>
            <XAxis dataKey="etapa" axisLine={false} tickLine={false}
              tick={{fill:'#94a3b8',fontSize:8,fontWeight:700}}
              interval={0} angle={-38} textAnchor="end"/>
            <YAxis axisLine={false} tickLine={false} tick={{fill:'#94a3b8',fontSize:9}}/>
            <Tooltip content={<TooltipEmbudo/>}/>
            <Bar dataKey="total" radius={[6,6,0,0]} isAnimationActive={false}>
              {(embudoCRM || []).map((_,index)=>(
                <Cell key={`crm-${index}`} fill={COLORES_EMBUDO_CRM[index % COLORES_EMBUDO_CRM.length]}/>
              ))}
              <LabelList dataKey="total" position="top" style={{fill:'#475569',fontSize:9,fontWeight:900}}/>
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="w-[180px] overflow-y-auto flex flex-col gap-1.5 py-1 pr-1">
          {(embudoCRM || []).map((entry, index) => {
          const pct = ((Number(entry.total) / totalBaseEmbudoCRM) * 100).toFixed(1);
          return <div key={index} className="flex items-center gap-2 min-w-0"><div className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: COLORES_EMBUDO_CRM[index % COLORES_EMBUDO_CRM.length] }} /><span className="text-[8px] text-slate-400 truncate leading-tight flex-1 uppercase">{entry.etapa}</span><span className="text-[8px] font-black text-slate-800 shrink-0">{entry.total}</span><span className="text-[8px] font-bold text-slate-400 shrink-0">({pct}%)</span></div>;
        })}
      </div>
    </div>
  );

  const GraficoEmbudoJOT = () => (
    <div className="flex gap-4 h-full">
      <div className="flex-1 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={embudoJotform || []} margin={{top:24,right:8,left:0,bottom:64}} barCategoryGap="18%">
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9"/>
            <XAxis dataKey="etapa" axisLine={false} tickLine={false}
              tick={{fill:'#94a3b8',fontSize:8,fontWeight:700}}
              interval={0} angle={-38} textAnchor="end"/>
            <YAxis axisLine={false} tickLine={false} tick={{fill:'#94a3b8',fontSize:9}}/>
            <Tooltip content={<TooltipEmbudo/>}/>
            <Bar dataKey="total" radius={[6,6,0,0]} isAnimationActive={false}>
              {(embudoJotform || []).map((_,index)=>(
                <Cell key={`jot-${index}`} fill={COLORES_EMBUDO_JOT[index % COLORES_EMBUDO_JOT.length]}/>
              ))}
              <LabelList dataKey="total" position="top" style={{fill:'#475569',fontSize:9,fontWeight:900}}/>
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="w-[180px] overflow-y-auto flex flex-col gap-1.5 py-1 pr-1">
        {(embudoJotform || []).map((entry, index) => {
          const pct = ((Number(entry.total) / totalBaseEmbudoJOT) * 100).toFixed(1);
          return <div key={index} className="flex items-center gap-2 min-w-0"><div className="w-2 h-2 rounded-sm shrink-0" style={{ backgroundColor: COLORES_EMBUDO_JOT[index % COLORES_EMBUDO_JOT.length] }} /><span className="text-[8px] text-slate-400 truncate leading-tight flex-1 uppercase">{entry.etapa}</span><span className="text-[8px] font-black text-slate-800 shrink-0">{entry.total}</span><span className="text-[8px] font-bold text-slate-400 shrink-0">({pct}%)</span></div>;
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
        <tr className="border-b border-slate-200">
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest">PLAN</th>
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest">VELOCIDAD REF.</th>
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest text-right">INGRESADOS</th>
          <th className="py-2 px-2 text-[8px] font-black text-slate-400 uppercase tracking-widest text-right">ACTIVOS</th>
        </tr>
      </thead>
      <tbody>
        {FILAS_PLANES.map((fila) => {
          const d = PLANES_CAT[fila.key] || { ingresados: 0, activos: 0 };
          return (
            <tr key={fila.key} className="border-b border-slate-100 last:border-0">
              <td className="py-2.5 px-2 text-[10px] font-black text-slate-700 uppercase">{fila.label}</td>
              <td className="py-2.5 px-2 text-[9px] font-bold text-slate-400">{fila.velocidad}</td>
              <td className="py-2.5 px-2 text-[11px] font-black text-violet-600 text-right">{d.ingresados} <span className="text-[9px] font-bold text-slate-400">({pctPlan(d.ingresados, TOT_PLANES.ing)})</span></td>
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
      <div className="bg-violet-600 text-white p-5 rounded-2xl flex justify-between items-center shadow-xl border-b-4 border-violet-700">
        <div>
          <h2 className="text-lg font-black italic tracking-tighter flex items-center gap-2 uppercase"><Telescope size={20} strokeWidth={2.2} /> REPORTE 180° — VISIÓN ANALÍTICA</h2>
          <p className="text-[9px] font-bold text-violet-300 tracking-[0.2em] uppercase">
            KPIs · EMBUDOS · PLANES · MAPA DE CALOR
            <span className="ml-3 bg-violet-700 px-2 py-0.5 rounded-full text-violet-200 not-italic">
              {calcularDiasFiltro(filtros.fechaDesde, filtros.fechaHasta)} DÍA(S) DE {diasDelMes(filtros.fechaDesde)}
            </span>
          </p>
        </div>
        {/* El botón "Aplicar" de esta franja se quitó: duplicaba "Aplicar filtros" del panel.
            En su lugar queda el aviso de carga (2026-12-18). */}
        {loading && (
          <span className="flex items-center gap-2 bg-white/15 border border-white/25 px-4 py-2 rounded-xl text-[10px] font-black tracking-widest uppercase" role="status">
            <Loader2 size={14} className="animate-spin" /> Cargando reporte…
          </span>
        )}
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
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">ASESOR</label>
            {/* Lista de asesores: se escribe para buscar (sin tildes ni mayúsculas) */}
            <SelectorBuscable valor={filtros.asesor} opciones={nombresAsesores} textoTodos="TODOS"
              onCambiar={(v) => updateFiltro180('asesor', v)}
              className={inputCls} />
          </div>
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">SUPERVISOR</label>
            <input type="text" placeholder="BUSCAR..." className={inputCls} value={filtros.supervisor} onChange={e => updateFiltro180('supervisor', e.target.value)} />
          </div>
          <div className="flex flex-col gap-2"><label className="text-[9px] font-black text-slate-900 italic tracking-widest uppercase">ETAPA CRM</label>
            <MultiSelectCanal
              value={filtros.etapaCRM || []}
              onChange={vals => updateFiltro180('etapaCRM', vals)}
              options={etapasCRM || []}
              accentColor="slate"
              placeholder="TODAS LAS ETAPAS"
            />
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
          <button onClick={() => onFetch(filtros)} disabled={loading} aria-busy={loading} className="bg-violet-600 hover:bg-violet-500 disabled:opacity-70 disabled:cursor-wait text-white h-[42px] rounded-xl text-[10px] font-black shadow-lg transition-all active:scale-95 uppercase">{loading ? "CARGANDO..." : "APLICAR FILTROS"}</button>
        </div>
      </div>

      {error && !loading && (
        <div className="flex flex-wrap items-center gap-3 bg-red-50 border border-red-200 text-red-700 rounded-2xl px-5 py-4" role="alert">
          <AlertTriangle size={18} className="shrink-0" />
          <div className="flex-1 min-w-[220px]">
            <p className="text-[10px] font-black uppercase tracking-wider">No se pudo cargar el Reporte 180°</p>
            <p className="text-[11px] font-semibold mt-0.5">{error}</p>
          </div>
          <button type="button" onClick={() => onFetch(filtros)}
            className="flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest">
            <RotateCw size={13} /> Reintentar
          </button>
        </div>
      )}

      {/* Mientras carga (o si falló), los números se atenúan para que un 0 no se
          lea como dato real. */}
      <div className="relative space-y-6" aria-busy={loading}>
        {loading && (
          <div className="absolute inset-0 z-20 flex items-start justify-center pt-24 bg-white/60 backdrop-blur-[1px] rounded-2xl">
            <span className="flex items-center gap-2 bg-white border border-slate-200 shadow-lg px-5 py-3 rounded-xl text-[10px] font-black text-slate-700 uppercase tracking-widest">
              <Loader2 size={16} className="animate-spin text-violet-600" /> Cargando reporte… puede tardar hasta un minuto
            </span>
          </div>
        )}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 ${error && !loading ? 'opacity-40' : ''}`}>
        {/* Estilo semáforo (2026-12-18): número negro y color según la meta.
            Las metas de cantidad ya vienen prorrateadas al período (metaDinamica). */}
        <KpiCard180 estilo="semaforo" Icono={Inbox}       index={0} label="VENTAS INGRESOS JOT" meta={METAS.ingresos_jot}     real={kpis.ingresos_jot}             tipo="numero"     rotuloMeta="META A LA FECHA" notaMeta={`Mes: ${Number(METAS_BASE.ingresos_jot).toLocaleString()}`} />
        <KpiCard180 estilo="semaforo" Icono={CircleCheck} index={1} label="VENTAS ACTIVAS"       meta={METAS.ventas_activas}   real={kpis.ventas_activas}           tipo="numero"     rotuloMeta="META A LA FECHA" notaMeta={`Mes: ${Number(METAS_BASE.ventas_activas).toLocaleString()}`} />
        <KpiCard180 estilo="semaforo" Icono={Wrench}      index={5} label="VENTA SERVICIO"       meta={METAS.ventas_servicio}  real={kpis.ventas_servicio}          tipo="numero" />
        <KpiCard180 estilo="semaforo" Icono={Trash2}      index={2} label="DESCARTE"             meta={METAS.pct_descarte}     real={Number(kpis.pct_descarte)}     tipo="porcentaje" invertido={true} rotuloMeta="TOPE" />
        <KpiCard180 estilo="semaforo" Icono={Target}      index={3} label="EFECTIVIDAD"          meta={METAS.pct_efectividad}  real={Number(kpis.pct_efectividad)}  tipo="porcentaje" />
        <KpiCard180 estilo="semaforo" Icono={Users}       index={4} label="TERCERA EDAD"         meta={METAS.pct_tercera_edad} real={Number(kpis.pct_tercera_edad)} tipo="porcentaje" />
      </div>

      <div className={`grid grid-cols-1 lg:grid-cols-3 gap-6 ${error && !loading ? 'opacity-40' : ''}`}>
        <ExpandableChart title={`EMBUDO CRM — ETAPAS DE NEGOCIACIÓN — TOTAL: ${totalBaseEmbudoCRM}`} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={620}>
          <h3 className="text-[10px] font-black text-slate-800 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
            <span className="w-2 h-2 bg-violet-500 rounded-full"></span>
            EMBUDO CRM — ETAPAS DE NEGOCIACIÓN
            <span className="ml-2 bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full text-[8px] font-black not-italic">TOTAL: {totalBaseEmbudoCRM}</span>
          </h3>
          <ChartArea h={340}><GraficoEmbudoCRM /></ChartArea>
        </ExpandableChart>

        <ExpandableChart title={`EMBUDO JOTFORM — ESTADOS NETLIFE — TOTAL: ${totalBaseEmbudoJOT}`} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={620}>
          <h3 className="text-[10px] font-black text-slate-800 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
            <span className="w-2 h-2 bg-violet-500 rounded-full"></span>
            EMBUDO JOTFORM — ESTADOS NETLIFE
            <span className="ml-2 bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full text-[8px] font-black not-italic">TOTAL: {totalBaseEmbudoJOT}</span>
          </h3>
          <ChartArea h={340}><GraficoEmbudoJOT /></ChartArea>
        </ExpandableChart>

        <ExpandableChart title="PLANES POR CATEGORÍA — NOVONET" className="bg-white p-6 rounded-2xl border border-slate-200 shadow-md" modalHeight={620}>
          <h3 className="text-[10px] font-black text-slate-800 mb-4 italic tracking-widest flex items-center gap-2 uppercase">
            <span className="w-2 h-2 bg-violet-500 rounded-full"></span>
            PLANES POR CATEGORÍA — INGRESADOS / ACTIVOS
          </h3>
          <p className="text-[8px] font-bold text-slate-400 mb-2 uppercase">VELOCIDAD = RANGO DE REFERENCIA FIJO POR CATEGORÍA, NO POR VENTA INDIVIDUAL. % = PARTICIPACIÓN SOBRE EL TOTAL DE PLANES (SERV. ADICIONALES SOBRE EL MISMO TOTAL).</p>
          <TablaPlanesPorCategoria />
        </ExpandableChart>
      </div>
      </div>

      {/* Mapa de calor (2026-12-18): cerrado por defecto, se consulta solo al abrirlo. */}
      <MapaCalor180 filtrosAplicados={filtrosAplicados} endpoint={`${apiBase}/reporte180/mapa-calor`} empresa={empresa} tema="violeta" />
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

  const tdD  = "text-center px-3 py-2 border-r border-slate-100 w-16 whitespace-nowrap";
  const tdDB = "text-center px-3 py-2 border-r border-slate-400 w-16 whitespace-nowrap font-black";
  const thD  = "px-3 py-2 border-r border-slate-100 w-16 text-center whitespace-nowrap";
  const thDB = "px-3 py-2 border-r border-slate-400 w-16 text-center whitespace-nowrap";
  const NW   = 130;

  // Para KPI POR ASESOR: agrupar por supervisor
  const renderRows = () => {
    if (!isAsesor) {
      return safeData.map((row, i) => renderDataRow(row, i));
    }
    // Agrupar asesores por su supervisor
    const grupos = {};
    safeData.forEach(row => {
      const sup = row.sup_nombre || 'SIN SUPERVISOR';
      if (!grupos[sup]) grupos[sup] = [];
      grupos[sup].push(row);
    });
    const supKeys = Object.keys(grupos).sort();
    let globalIdx = 0;
    return supKeys.flatMap(sup => {
      const rows = grupos[sup];
      const supTotal = {
        ventas_crm: rows.reduce((a, r) => a + Number(r.ventas_crm || 0), 0),
        ingresos_reales: rows.reduce((a, r) => a + Number(r.ingresos_reales || 0), 0),
        ventas_dia_form: rows.reduce((a, r) => a + Number(r.ventas_dia_form || 0), 0),
        venta_seguimiento: rows.reduce((a, r) => a + Number(r.venta_seguimiento || 0), 0),
        gestionables: rows.reduce((a, r) => a + Number(r.gestionables || 0), 0),
      };
      const headerRow = (
        <tr key={`sup-${sup}`} className="bg-blue-900/90 text-white text-[8px] font-black border-b border-blue-700">
          <td className="px-2 py-1 border-r border-blue-700 sticky left-0 bg-blue-900 z-10 whitespace-nowrap"
            style={{ width: NW, minWidth: NW, maxWidth: NW }} colSpan={1}>
            👥 {sup}
          </td>
          <td className="text-center border-r border-blue-700 px-2 text-blue-200" colSpan={5}>
            Gest: {supTotal.gestionables}
          </td>
          <td className="text-center border-r border-blue-700 px-2">{supTotal.ventas_crm}</td>
          <td className="text-center border-r border-blue-700 px-2">{supTotal.ingresos_reales}</td>
          <td className="text-center border-r border-blue-700 px-2 text-orange-300 font-black">{supTotal.ventas_dia_form}</td>
          <td className="text-center border-r border-blue-700 px-2 text-yellow-300">{supTotal.venta_seguimiento}</td>
          <td colSpan={6} className="px-2 text-blue-300">{rows.length} asesor{rows.length !== 1 ? 'es' : ''}</td>
        </tr>
      );
      const dataRows = rows.map((row, i) => renderDataRow(row, globalIdx++, true));
      return [headerRow, ...dataRows];
    });
  };

  const renderDataRow = (row, i, indented = false) => (
    <tr key={i} className={`border-b border-slate-200 hover:bg-blue-50/40 transition-colors text-[8px] ${i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'}`}>
      <td className="px-2 py-1.5 border-r border-slate-300 sticky left-0 font-black text-slate-800 whitespace-nowrap truncate"
        style={{ background: i % 2 === 0 ? 'white' : '#f8fafc', width: NW, minWidth: NW, maxWidth: NW, paddingLeft: indented ? 20 : 8 }}>
        {indented && <span className="text-slate-400 mr-1">↳</span>}{row.nombre_grupo}
      </td>
      <td className={tdD}>{row.real_mes || '—'}</td>
      <td className={tdD}>{row.backlog ?? '—'}</td>
      <td className={`${tdD} bg-slate-50 font-black`}>{row.total_activas_calculada || '—'}</td>
      <td className={`${tdDB} text-slate-400`}>—</td>
      <td className={tdDB}>{row.gestionables || '—'}</td>
      <td className={tdD}>{row.ventas_crm || '—'}</td>
      <td className={`${tdDB} font-black text-blue-700`}>{row.ingresos_reales || '—'}</td>
      <td className="text-center px-3 py-2 border-r border-orange-300 w-16 whitespace-nowrap font-black text-orange-600 bg-orange-50">
        {row.ventas_dia_form > 0 ? row.ventas_dia_form : '—'}
      </td>
      <td className={`text-center px-3 py-2 border-r border-slate-400 w-16 whitespace-nowrap font-black ${Number(row.venta_seguimiento) > 0 ? 'text-amber-700 bg-amber-50' : 'text-slate-400'}`}>
        {row.venta_seguimiento > 0 ? row.venta_seguimiento : '—'}
      </td>
      <td className={tdDB}>{row.efectividad_real != null ? `${Number(row.efectividad_real).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.descarte != null ? `${Number(row.descarte).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.tasa_instalacion != null ? `${Number(row.tasa_instalacion).toFixed(1)}%` : '—'}</td>
      <td className={`${tdDB} bg-slate-50`}>{row.eficiencia != null ? `${Number(row.eficiencia).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.tarjeta_credito && row.ingresos_reales ? `${((Number(row.tarjeta_credito)/Number(row.ingresos_reales))*100).toFixed(1)}%` : '—'}</td>
      <td className={tdDB}>{row.tercera_edad && row.real_mes ? `${((Number(row.tercera_edad)/Number(row.real_mes))*100).toFixed(1)}%` : '—'}</td>
      <td className="text-center px-3 py-2 w-16 whitespace-nowrap">{row.regularizacion || '—'}</td>
    </tr>
  );

  return (
    <div className="bg-white border border-slate-300 shadow-2xl rounded-xl overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex justify-between items-center">
        <h2 className="text-[10px] font-black uppercase italic tracking-[0.2em] text-slate-800 flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-500 inline-block"></span>
          {title} <span className="text-slate-500 font-mono normal-case">({safeData.length} registros)</span>
        </h2>
        <button onClick={descargarExcel} className="text-[9px] bg-blue-600 hover:bg-blue-500 px-4 py-1.5 rounded-full font-black transition-all flex items-center gap-2 text-white uppercase">⬇️ EXCEL</button>
      </div>
      <div className={`overflow-auto ${hasScroll ? 'max-h-[420px]' : ''}`}>
        <table className="text-[9px] border-collapse uppercase" style={{ minWidth: '100%', tableLayout: 'auto' }}>
          <thead>
            <tr className="bg-slate-200 border-b border-slate-400 font-black text-[8px]">
              <th className="p-2 border-r border-slate-400 sticky left-0 bg-slate-200 z-10 text-left whitespace-nowrap" style={{ width: NW, minWidth: NW, maxWidth: NW }}>ENTIDAD</th>
              <th colSpan="4" className="border-r border-slate-400 text-center bg-slate-100 py-1">PRES. VENTAS ACTIVAS</th>
              <th className="border-r border-slate-400 text-center px-3">GEST.</th>
              <th colSpan="4" className="border-r border-slate-400 text-center bg-orange-50 py-1 text-orange-800">VENTAS SUBIDAS</th>
              <th className="border-r border-slate-400 text-center px-3">EFECT. %</th>
              <th className="border-r border-slate-400 text-center px-3">DESC. %</th>
              <th className="border-r border-slate-400 text-center px-3">INST. %</th>
              <th className="border-r border-slate-400 text-center px-3 bg-slate-50">EFIC. %</th>
              <th className="border-r border-slate-400 text-center px-3">TJC. %</th>
              <th className="border-r border-slate-400 text-center px-3">3ED. %</th>
              <th className="text-center px-3">REGU.</th>
            </tr>
            <tr className="bg-white border-b border-slate-400 text-[8px] text-slate-500 font-black">
              <th className="p-2 border-r border-slate-400 sticky left-0 bg-white z-10 text-left" style={{ width: NW, minWidth: NW, maxWidth: NW }}>NOMBRE</th>
              <th className={thD}>REAL</th><th className={thD}>BACK</th>
              <th className="px-3 py-2 border-r border-slate-100 w-16 text-center bg-slate-50 font-bold whitespace-nowrap">TOT</th>
              <th className={thDB}>CREC</th><th className={thDB}>TOT</th>
              <th className={thD}>CRM</th>
              <th className={thDB}>JOTF</th>
              <th className="px-3 py-2 border-r border-orange-300 w-16 text-center bg-orange-50 font-black whitespace-nowrap text-orange-700">DÍA</th>
              <th className="px-3 py-2 border-r border-slate-400 w-16 text-center bg-amber-50 font-black whitespace-nowrap text-amber-700">SEGUIM.</th>
              <th className={thDB}>REAL</th><th className={thDB}>REAL</th><th className={thDB}>REAL</th>
              <th className="px-3 py-2 border-r border-slate-400 w-16 text-center bg-slate-50 font-bold whitespace-nowrap">REAL</th>
              <th className={thDB}>REAL</th><th className={thDB}>REAL</th>
              <th className="px-3 py-2 w-16 text-center whitespace-nowrap">REAL</th>
            </tr>
            <tr className="bg-slate-200 text-slate-800 text-[8px] font-black border-b-2 border-slate-400">
              <td className="px-2 py-1.5 border-r border-slate-400 sticky left-0 bg-slate-200 z-10 whitespace-nowrap" style={{ width: NW, minWidth: NW, maxWidth: NW }}>▶ TOTAL</td>
              <td className="text-center border-r border-slate-700 px-3 py-1.5">{totals.real_mes}</td>
              <td className="text-center border-r border-slate-700 px-3">{totals.backlog}</td>
              <td className="text-center border-r border-slate-700 px-3 bg-slate-700 text-white">{totals.total_activas_calculada}</td>
              <td className="text-center border-r border-slate-600 px-3 text-slate-400">—</td>
              <td className="text-center border-r border-slate-600 px-3">{totals.gestionables}</td>
              <td className="text-center border-r border-slate-700 px-3">{totals.ventas_crm}</td>
              <td className="text-center border-r border-slate-600 px-3 font-black">{totals.ingresos_reales}</td>
              <td className="text-center border-r border-orange-300 px-3 font-black text-orange-700 bg-orange-50">{totals.ventas_dia_form}</td>
              <td className="text-center border-r border-slate-600 px-3 font-black text-amber-700 bg-amber-50">{totals.venta_seguimiento}</td>
              <td className="text-center border-r border-slate-600 px-3">{totals.efectividad_real}%</td>
              <td className="text-center border-r border-slate-600 px-3">{totals.descarte}%</td>
              <td className="text-center border-r border-slate-600 px-3">{totals.tasa_instalacion}%</td>
              <td className="text-center border-r border-slate-400 px-3 bg-slate-50">{totals.eficiencia}%</td>
              <td className="text-center border-r border-slate-600 px-3">{tarjetaPct}%</td>
              <td className="text-center border-r border-slate-600 px-3">{terceraEdadPct}%</td>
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
