/**
 * TABLA KPI COMERCIAL — NOVONET
 *
 * Estructura definida por gerencia (Excel dato.xlsx): cada indicador con su
 * Pto (meta) y su Real. Se usa dos veces: nivel Supervisor y nivel Asesor
 * (este último agrupado por supervisor).
 *
 * Consume: GET /api/kpi-comercial?fechaDesde=&fechaHasta=
 *
 * Semáforo:
 *   verde  = cumple o supera la meta
 *   ámbar  = entre 80% y 100% de la meta
 *   rojo   = por debajo del 80%
 * En Descarte % es al revés (menos es mejor).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { exportarKpiExcel } from '../utils/exportarKpiExcel';
import { ordenarFilasKpi } from '../utils/ordenKpi';

// ── Definición de columnas ───────────────────────────────────────────────────
// tipo: 'num' entero | 'pct' porcentaje | 'calc' solo real (sin meta)
// invertido: true → menos es mejor (Descarte)
const COLUMNAS = [
  { grupo: 'N Leads Total',        campo: 'leads_total',       meta: 'meta_leads_total',       tipo: 'num' },
  { grupo: 'N Leads Gestion.',     campo: 'leads_gestion',     meta: 'meta_leads_gestion',     tipo: 'num' },
  { grupo: '% Gest. vs Totales',   campo: 'pct_gestion_vs_total', meta: null,                  tipo: 'calc' },
  { grupo: 'JOT / Leads Tot.', campo: 'pct_efect_vs_leads',   meta: 'meta_pct_efect_leads',   tipo: 'pct' },
  { grupo: 'Efectividad',   campo: 'pct_efect_vs_gestion', meta: 'meta_pct_efect_gestion', tipo: 'pct' },
  { grupo: 'Efect. efectiva', campo: 'pct_efectividad_efectiva', meta: null, tipo: 'calc' },
  { grupo: 'Efect. ácida', campo: 'pct_efectividad_acida', meta: null, tipo: 'calc' },
  { grupo: 'Descarte %',           campo: 'pct_descarte',      meta: 'meta_pct_descarte',      tipo: 'pct', invertido: true },
  { grupo: 'Ingresos CRM',         campo: 'ingresos_crm',      meta: null,                     tipo: 'calc' },
  { grupo: 'Ingresos Tot. Jot',    campo: 'ingresos_jot',      meta: 'meta_ingresos_jot',      tipo: 'num' },
  { grupo: 'Ingresos Jot ácido',   campo: 'ingresos_jot_acido', meta: null,                     tipo: 'calc' },
  { grupo: 'Activa Mes',           campo: 'activa_mes',        meta: null,                     tipo: 'calc' },
  { grupo: 'Activas Back.',        campo: 'activas_backlog',   meta: null,                     tipo: 'calc' },
  { grupo: 'Activas Totales',      campo: 'activas_totales',   meta: 'meta_activas_totales',   tipo: 'num' },
  { grupo: 'Tasa Activación',      campo: 'pct_tasa_activacion', meta: 'meta_pct_tasa_activacion', tipo: 'pct' },
  { grupo: 'Tarjeta %',            campo: 'pct_tarjeta',       meta: 'meta_pct_tarjeta',       tipo: 'pct' },
  { grupo: '% 3ra Edad',           campo: 'pct_tercera_edad',  meta: 'meta_pct_tercera_edad',  tipo: 'pct' },
  { grupo: '% Planes 150/200',     campo: 'pct_planes_150_200', meta: 'meta_pct_planes',       tipo: 'pct' },
  { grupo: 'Por Regularizar',      campo: 'por_regularizar',   meta: null,                     tipo: 'calc' },
  { grupo: 'ATC', campo: 'pct_atc', conteo: 'atc_n', etiquetaConteo: 'N. ATC', metaFija: 50, tipo: 'pct', invertido: true },
  { grupo: 'Fuera de cobertura', campo: 'pct_fuera_cobertura', conteo: 'fuera_cobertura_n', etiquetaConteo: 'N. Fuera de cobertura', metaFija: 3, tipo: 'pct', invertido: true },
  { grupo: 'Zona peligrosa', campo: 'pct_zona_peligrosa', conteo: 'zona_peligrosa_n', etiquetaConteo: 'N. Zona peligrosa', metaFija: 3, tipo: 'pct', invertido: true },
];

const anchoColumna = (col) => col.conteo ? 3 : (col.meta ? 2 : 1);

const n = (v) => Number(v || 0);

// Las metas de porcentaje vienen 0-1 desde la BD; los reales vienen 0-100.
// divisor: para el modo DIARIO se divide la meta mensual entre los días
// operativos del mes (26 en agosto). Los porcentajes NO se dividen: una meta
// de 23% de efectividad es 23% tanto en el mes como en un día suelto.
const metaMostrada = (col, fila, divisor = 1) => {
  if (col.metaFija != null) return col.metaFija;
  if (!col.meta) return null;
  const v = n(fila[col.meta]);
  if (col.tipo === 'pct') return v * 100;
  return divisor > 1 ? v / divisor : v;
};

const fmt = (col, v) => {
  if (v === null || v === undefined) return '—';
  return col.tipo === 'pct' || col.tipo === 'calc' && String(col.campo).startsWith('pct')
    ? `${Number(v).toFixed(1)}%`
    : Math.round(Number(v)).toLocaleString('es-EC');
};

const colorSemaforo = (col, real, meta) => {
  if (meta === null || meta === 0) return 'text-slate-700';
  const ratio = n(real) / n(meta);
  if (col.invertido) {
    if (ratio <= 1)   return 'text-emerald-600';
    if (ratio <= 1.2) return 'text-amber-600';
    return 'text-rose-600';
  }
  if (ratio >= 1)   return 'text-emerald-600';
  if (ratio >= 0.8) return 'text-amber-600';
  return 'text-rose-600';
};

// ── Tamaños de letra (2026-12-17) ────────────────────────────────────────────
// 'normal' = como siempre (9 px). 'grande' = valores más legibles con jerarquía:
// Real resalta (13 px negrita), Pto queda secundario en gris (11 px), nombres 12 px.
// Las clases van escritas completas para que Tailwind las detecte.
const TAMANOS = {
  normal: {
    tabla: 'text-[9px]', celda: 'px-2 py-1.5', pto: '', conteo: '', real: '',
    nombre: '', colNombre: 'min-w-[170px]', head: '', filaGrupo: 'py-1.5',
    total: 'py-2', totalNombre: 'text-[9px]', alto: 'max-h-[600px]',
  },
  grande: {
    tabla: 'text-[11px]', celda: 'px-3 py-2', pto: 'text-[11px]', conteo: 'text-[12px]', real: 'text-[13px] !font-black',
    nombre: 'text-[12px]', colNombre: 'min-w-[240px]', head: 'text-[10px]', filaGrupo: 'py-2',
    total: 'py-2.5', totalNombre: 'text-[11px]', alto: 'max-h-[720px]',
  },
};

// ─────────────────────────────────────────────────────────────────────────────
export default function TablaKpiComercial({
  titulo,
  filas = [],
  total = null,
  agrupado = false,
  // divisorMeta = días operativos del mes. Se usa en Monitoreo para mostrar
  // la meta DIARIA (mensual ÷ 26). En 1 muestra la meta mensual tal cual.
  divisorMeta = 1,
  // Respuesta completa de /api/kpi-comercial ({ empresa, fechaDesde, fechaHasta,
  // asesores }) — la usa solo el Excel para título, periodo y metas %.
  contexto = null,
  // 'normal' | 'grande' — 'grande' solo se usa hoy en KPI POR ASESOR (Indicadores).
  tamano = 'normal',
}) {
  const T = TAMANOS[tamano] || TAMANOS.normal;
  const [abiertos, setAbiertos] = useState({});
  const scrollSuperiorRef = useRef(null);
  const scrollTablaRef = useRef(null);
  const tablaRef = useRef(null);
  const [anchoTabla, setAnchoTabla] = useState(0);
  const filasOrdenadas = useMemo(() => ordenarFilasKpi(filas), [filas]);

  useEffect(() => {
    const actualizar = () => setAnchoTabla(tablaRef.current?.scrollWidth || 0);
    actualizar();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(actualizar) : null;
    if (tablaRef.current && observer) observer.observe(tablaRef.current);
    window.addEventListener('resize', actualizar);
    return () => { observer?.disconnect(); window.removeEventListener('resize', actualizar); };
  }, [filas, total, agrupado]);

  const grupos = useMemo(() => {
    if (!agrupado) return null;
    const m = {};
    for (const f of filasOrdenadas) {
      const k = f.supervisor || 'SIN ASIGNAR';
      (m[k] = m[k] || []).push(f);
    }
    return Object.entries(m).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filasOrdenadas, agrupado]);

  // Descarga con el formato de gerencia (FORMATO CONTROL SEMANAL VENTAS …,
  // hoja METAS NOVONET): mismas columnas, Pto/Real, subtotales por supervisor.
  const [exportando, setExportando] = useState(false);
  const exportarExcel = async () => {
    if (exportando) return;
    setExportando(true);
    try {
      await exportarKpiExcel({
        titulo, filas: filasOrdenadas, total, agrupado, divisorMeta,
        empresa: contexto?.empresa,
        fechaDesde: contexto?.fechaDesde,
        fechaHasta: contexto?.fechaHasta,
        filasMeta: contexto?.asesores,
      });
    } catch (e) {
      console.error('[KPI-EXCEL]', e);
      alert('No se pudo generar el Excel. Intenta de nuevo.');
    } finally {
      setExportando(false);
    }
  };

  const celdas = (f, destacado = false) => COLUMNAS.flatMap((c) => {
    const real = n(f[c.campo]);
    const meta = metaMostrada(c, f, divisorMeta);
    const base = `text-center ${T.celda} whitespace-nowrap tabular-nums ${destacado ? 'font-black' : 'font-semibold'}`;
    const out = [];
    if (meta !== null) {
      out.push(
        <td key={`${c.campo}-pto`} className={`${base} ${T.pto} text-slate-400 bg-slate-50/60 border-r border-slate-100`}>
          {fmt(c, meta)}
        </td>
      );
    }
    if (c.conteo) {
      out.push(
        <td key={`${c.campo}-n`} className={`${base} ${T.conteo} text-slate-700 border-r border-slate-100`}>
          {fmt({ tipo: 'num' }, f[c.conteo])}
        </td>
      );
    }
    out.push(
      <td key={`${c.campo}-real`} className={`${base} ${T.real} ${colorSemaforo(c, real, meta)} border-r border-slate-200`}>
        {fmt(c, real)}
      </td>
    );
    return out;
  });

  const filaTotal = total && (
    <tr className="bg-slate-800 text-white border-b-2 border-slate-900">
      <td className={`px-3 ${T.total} sticky left-0 bg-slate-800 z-20 font-black ${T.totalNombre} whitespace-nowrap`}>
        {total.nombre || 'TOTAL'}
      </td>
      {COLUMNAS.flatMap((c) => {
        const real = n(total[c.campo]);
        const meta = metaMostrada(c, total, divisorMeta);
        const out = [];
        if (meta !== null) out.push(<td key={`t-${c.campo}-p`} className={`text-center px-2 ${T.total} ${T.pto} text-slate-400 font-bold tabular-nums`}>{fmt(c, meta)}</td>);
        if (c.conteo) out.push(<td key={`t-${c.campo}-n`} className={`text-center px-2 ${T.total} ${T.conteo} font-black tabular-nums`}>{fmt({ tipo: 'num' }, total[c.conteo])}</td>);
        out.push(<td key={`t-${c.campo}-r`} className={`text-center px-2 ${T.total} ${T.real} font-black tabular-nums border-r border-slate-700`}>{fmt(c, real)}</td>);
        return out;
      })}
    </tr>
  );

  return (
    <div className="bg-white rounded-2xl shadow-lg border border-slate-200 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-3 bg-slate-50 border-b border-slate-200">
        <h3 className="text-[11px] font-black uppercase tracking-wide text-slate-700">
          <span className="text-blue-500 mr-2">●</span>{titulo}
          <span className="ml-2 text-slate-400 font-bold normal-case">({filas.length} registros)</span>
        </h3>
        <button
          onClick={exportarExcel}
          disabled={exportando}
          className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-wait text-white text-[9px] font-black uppercase px-4 py-2 rounded-lg shadow transition-all active:scale-95"
        >
          {exportando ? 'Generando…' : '⬇ Excel'}
        </button>
      </div>

      <div ref={scrollSuperiorRef} onScroll={(e) => { if (scrollTablaRef.current) scrollTablaRef.current.scrollLeft = e.currentTarget.scrollLeft; }} className="overflow-x-auto overflow-y-hidden border-b border-slate-200">
        <div style={{ width: anchoTabla, height: 8 }} />
      </div>
      <div ref={scrollTablaRef} onScroll={(e) => { if (scrollSuperiorRef.current) scrollSuperiorRef.current.scrollLeft = e.currentTarget.scrollLeft; }} className={`overflow-x-auto ${T.alto}`}>
        <table ref={tablaRef} className={`w-full ${T.tabla} border-collapse`}>
          <thead className="sticky top-0 z-30">
            {/* Fila 1: nombre del indicador */}
            <tr className={`bg-slate-100 text-slate-700 font-black uppercase ${T.head}`}>
              <th rowSpan={2} className={`px-3 py-2 text-left sticky left-0 bg-slate-100 z-40 border-r border-slate-300 ${T.colNombre}`}>
                Entidad
              </th>
              {COLUMNAS.map((c) => (
                <th key={c.grupo} colSpan={anchoColumna(c)}
                    className="px-2 py-2 text-center border-r border-slate-300 border-b border-slate-200">
                  {c.grupo}
                </th>
              ))}
            </tr>
            {/* Fila 2: Pto / Real */}
            <tr className={`bg-slate-50 text-slate-500 font-bold uppercase ${T.head}`}>
              {COLUMNAS.flatMap((c) => {
                const out = [];
                if (c.meta) out.push(<th key={`${c.campo}-hp`} className="px-2 py-1 text-center border-r border-slate-100">Pto</th>);
                if (c.metaFija != null) out.push(<th key={`${c.campo}-hp`} className="px-2 py-1 text-center border-r border-slate-100">Pto</th>);
                if (c.conteo) out.push(<th key={`${c.campo}-hn`} className="px-2 py-1 text-center border-r border-slate-100">{c.etiquetaConteo}</th>);
                out.push(<th key={`${c.campo}-hr`} className="px-2 py-1 text-center border-r border-slate-300">Real</th>);
                return out;
              })}
            </tr>
          </thead>

          <tbody>
            {filaTotal}

            {!agrupado && filasOrdenadas.map((f, i) => (
              <tr key={f.nombre || i} className={`border-b border-slate-100 ${i % 2 ? 'bg-slate-50/40' : 'bg-white'} hover:bg-blue-50/50`}>
                <td className={`px-3 py-1.5 font-black text-slate-700 sticky left-0 z-10 border-r border-slate-200 whitespace-nowrap ${T.nombre} ${i % 2 ? 'bg-slate-50' : 'bg-white'}`}>
                  {f.nombre}
                </td>
                {celdas(f)}
              </tr>
            ))}

            {agrupado && grupos.map(([sup, hijos]) => {
              const abierto = abiertos[sup] !== false; // abierto por defecto
              return [
                <tr key={`g-${sup}`}
                    onClick={() => setAbiertos(p => ({ ...p, [sup]: !abierto }))}
                    className="bg-blue-900 text-white cursor-pointer hover:bg-blue-800 border-b border-blue-700">
                  <td className={`px-3 ${T.filaGrupo} font-black sticky left-0 bg-blue-900 z-10 whitespace-nowrap ${T.nombre}`}>
                    {abierto ? '▾' : '▸'} {sup}
                    <span className="ml-2 font-bold text-blue-200">({hijos.length})</span>
                  </td>
                  <td colSpan={COLUMNAS.reduce((s, c) => s + anchoColumna(c), 0)}
                      className={`px-3 ${T.filaGrupo} text-blue-200 font-bold ${T.nombre}`}>
                    Leads: {hijos.reduce((s, h) => s + n(h.leads_total), 0).toLocaleString('es-EC')}
                    {'  ·  '}Gestionables: {hijos.reduce((s, h) => s + n(h.leads_gestion), 0).toLocaleString('es-EC')}
                    {'  ·  '}Ingresos CRM: {hijos.reduce((s, h) => s + n(h.ingresos_crm), 0).toLocaleString('es-EC')}
                  </td>
                </tr>,
                ...(abierto ? hijos.map((f, i) => (
                  <tr key={`${sup}-${f.nombre || i}`} className={`border-b border-slate-100 ${i % 2 ? 'bg-slate-50/40' : 'bg-white'} hover:bg-blue-50/50`}>
                    <td className={`px-3 py-1.5 pl-7 font-bold text-slate-600 sticky left-0 z-10 border-r border-slate-200 whitespace-nowrap ${T.nombre} ${i % 2 ? 'bg-slate-50' : 'bg-white'}`}>
                      ↳ {f.nombre}
                    </td>
                    {celdas(f)}
                  </tr>
                )) : []),
              ];
            })}

            {!filas.length && (
              <tr><td colSpan={99} className="text-center py-8 text-slate-400 font-bold">Sin datos en el rango seleccionado</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
