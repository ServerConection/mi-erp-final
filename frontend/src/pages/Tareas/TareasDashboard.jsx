/**
 * Dashboard de cumplimiento. Solo jefaturas y administradores.
 * El alcance de los datos lo decide el backend según el cargo.
 */

import { useState, useEffect, useCallback, createElement } from 'react';
import {
  BarChart, Bar, PieChart, Pie, Cell, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, LabelList} from 'recharts';
import {
  TrendingUp, AlertTriangle, Inbox, Clock, Eye, CheckCircle2, TimerReset,
  Target, Users, ListTodo, Activity, XCircle, CalendarDays,
  Flame, CalendarPlus, Gauge,
} from 'lucide-react';
import { tareasApi } from '../../hooks/useTareas';
import { SkeletonKpis, ErrorBox, Vacio, Avatar, BarraProgreso, fmtFechaCorta } from './ui';
import './tareas.css';
import { ValorApilado } from "../../utils/etiquetaBarra";

const COLOR_ESTADO = {
  PENDIENTE:   '#94a3b8',
  EN_PROCESO:  '#3b82f6',
  EN_REVISION: '#f59e0b',
  COMPLETADA:  '#10b981',
  CANCELADA:   '#cbd5e1',
};

export default function TareasDashboard({ onAbrirTarea }) {
  const [d, setD]           = useState(null);
  const [cargando, setCarg] = useState(true);
  const [error, setError]   = useState(null);
  const [meses, setMeses]   = useState(6);

  const cargar = useCallback(() => {
    setCarg(true);
    return tareasApi.dashboard(meses)
      .then(r => { setD(r.data); setError(null); })
      .catch(setError)
      .finally(() => setCarg(false));
  }, [meses]);

  // La carga remota pertenece al ciclo de vida del dashboard.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { cargar(); }, [cargar]);

  if (cargando && !d) {
    return (
      <div className="space-y-5">
        <SkeletonKpis />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="tk-skeleton h-72 rounded-2xl" />
          <div className="tk-skeleton h-72 rounded-2xl lg:col-span-2" />
        </div>
      </div>
    );
  }
  if (error) return <ErrorBox error={error} onReintentar={cargar} />;
  if (!d) return null;

  const k = d.kpis;
  if (k.total === 0) {
    return <Vacio titulo="Todavía no hay datos"
                  texto="Cuando el equipo empiece a registrar tareas, aquí verás el cumplimiento." />;
  }

  return (
    <div className="space-y-5">

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="inline-flex items-center gap-1.5 text-sm text-slate-500">
          <Eye size={14} /> Alcance: <strong className="text-slate-700">{d.alcance}</strong>
        </p>
        <select value={meses} onChange={e => setMeses(Number(e.target.value))}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10">
          <option value={3}>Últimos 3 meses</option>
          <option value={6}>Últimos 6 meses</option>
          <option value={12}>Últimos 12 meses</option>
        </select>
      </div>

      {/* ── KPIs ──────────────────────────────────────────────────────────── */}
      <div className="tk-stagger grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi
          label="Cumplimiento a tiempo"
          valor={k.cumplimiento_pct === null ? '—' : `${k.cumplimiento_pct}%`}
          detalle={`${k.a_tiempo} a tiempo · ${k.con_retraso} tarde`}
          icono={TrendingUp}
          tono={k.cumplimiento_pct === null ? 'slate'
              : k.cumplimiento_pct >= 85 ? 'emerald'
              : k.cumplimiento_pct >= 60 ? 'amber' : 'rose'}
        />
        <Kpi label="Tareas abiertas" valor={k.abiertas}
             detalle={`${k.total} en total`} icono={Inbox} tono="blue" />
        <Kpi label="Vencidas" valor={k.vencidas}
             detalle={k.vencidas > 0 ? `${k.promedio_dias_retraso} días de retraso promedio` : 'Ninguna'}
             icono={AlertTriangle} tono={k.vencidas > 0 ? 'rose' : 'emerald'} />
        <Kpi label="Esperando aprobación" valor={k.en_revision}
             detalle="En revisión del solicitante" icono={Clock} tono="amber" />
        <Kpi label="Pendientes por iniciar" valor={k.pendientes}
             detalle="Todavía no iniciadas" icono={ListTodo} tono="slate" />
        <Kpi label="En ejecución" valor={k.en_proceso}
             detalle="Trabajo actualmente activo" icono={Activity} tono="blue" />
        <Kpi label="Completadas" valor={k.completadas}
             detalle={k.promedio_dias_resolucion > 0 ? `${k.promedio_dias_resolucion} días promedio` : 'Sin tiempo promedio'}
             icono={CheckCircle2} tono="emerald" />
        <Kpi label="Tasa de finalización"
             valor={k.finalizacion_pct === null ? '—' : `${k.finalizacion_pct}%`}
             detalle={`${k.canceladas} cancelada${k.canceladas === 1 ? '' : 's'}`}
             icono={Target} tono={k.finalizacion_pct === null ? 'slate' : k.finalizacion_pct >= 80 ? 'emerald' : 'amber'} />
        <Kpi label="Vencen hoy" valor={k.vencen_hoy}
             detalle="Requieren atención hoy" icono={CalendarDays}
             tono={k.vencen_hoy > 0 ? 'amber' : 'emerald'} />
        <Kpi label="Próximas a vencer" valor={k.vencen_7_dias}
             detalle="Durante los próximos 7 días" icono={TimerReset} tono="blue" />
        <Kpi label="Canceladas" valor={k.canceladas}
             detalle="Fuera del flujo activo" icono={XCircle} tono="slate" />
        <Kpi label="Total registradas" valor={k.total}
             detalle={`${k.abiertas} permanecen abiertas`} icono={Inbox} tono="slate" />
        <Kpi label="Urgentes abiertas" valor={k.urgentes_abiertas}
             detalle="Prioridad urgente sin cerrar" icono={Flame}
             tono={k.urgentes_abiertas > 0 ? 'rose' : 'emerald'} />
        <Kpi label="Creadas este mes" valor={k.creadas_mes}
             detalle="Nuevos compromisos del mes" icono={CalendarPlus} tono="blue" />
        <Kpi label="Completadas este mes" valor={k.completadas_mes}
             detalle="Cierres realizados en el mes" icono={CheckCircle2} tono="emerald" />
        <Kpi label="Índice de vencimiento" valor={`${k.vencimiento_pct}%`}
             detalle={`${k.vencidas} de ${k.abiertas} abiertas`}
             icono={AlertTriangle} tono={k.vencimiento_pct > 20 ? 'rose' : k.vencimiento_pct > 0 ? 'amber' : 'emerald'} />
        <Kpi label="Antigüedad del trabajo" valor={`${k.antiguedad_abiertas_dias} d`}
             detalle="Promedio de tareas abiertas" icono={Clock} tono="amber" />
        <Kpi label="Progreso promedio" valor={`${k.progreso_promedio}%`}
             detalle="Avance de las tareas abiertas" icono={Gauge} tono="blue" />
      </div>

      {d.kpis_cuadres?.length > 0 && <CuadresKpi usuarios={d.kpis_cuadres} />}

      <div className="grid lg:grid-cols-3 gap-4">

        {/* ── Distribución por estado ─────────────────────────────────────── */}
        <Panel titulo="Distribución por estado">
          <ResponsiveContainer width="100%" height={240}>
            <PieChart>
              <Pie data={d.por_estado.filter(e => e.total > 0)} dataKey="total" nameKey="etiqueta"
                   cx="50%" cy="50%" innerRadius={52} outerRadius={82} paddingAngle={2}>
                {d.por_estado.filter(e => e.total > 0).map(e => (
                  <Cell key={e.estado} fill={COLOR_ESTADO[e.estado]} />
                ))}
              </Pie>
              <Tooltip contentStyle={tooltipStyle} />
              <Legend verticalAlign="bottom" height={36} iconType="circle"
                      wrapperStyle={{ fontSize: 12 }} />
            </PieChart>
          </ResponsiveContainer>
        </Panel>

        {/* ── Por área ────────────────────────────────────────────────────── */}
        <Panel titulo="Tareas por área" className="lg:col-span-2">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={d.por_area} margin={{ top: 5, right: 5, left: -18, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="area" tick={{ fontSize: 11, fill: '#64748b' }} interval={0}
                     angle={-15} textAnchor="end" height={54} />
              <YAxis tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} iconType="circle" />
              <Bar dataKey="pendientes"  name="Pendientes"  stackId="a" fill="#94a3b8" >
                <LabelList dataKey="pendientes" content={ValorApilado} />
              </Bar>
              <Bar dataKey="en_proceso"  name="En proceso"  stackId="a" fill="#3b82f6" >
                <LabelList dataKey="en_proceso" content={ValorApilado} />
              </Bar>
              <Bar dataKey="en_revision" name="En revisión" stackId="a" fill="#f59e0b" >
                <LabelList dataKey="en_revision" content={ValorApilado} />
              </Bar>
              <Bar dataKey="completadas" name="Completadas" stackId="a" fill="#10b981"
                   radius={[4, 4, 0, 0]} >
                <LabelList dataKey="completadas" content={ValorApilado} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Panel>
      </div>

      {/* ── Tendencia ─────────────────────────────────────────────────────── */}
      {d.tendencia.length > 1 && (
        <Panel titulo="Cumplimiento mes a mes"
               subtitulo="Porcentaje de tareas entregadas dentro de la fecha límite">
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={d.tendencia} margin={{ top: 5, right: 10, left: -18, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis dataKey="mes" tick={{ fontSize: 11, fill: '#64748b' }} />
              <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} unit="%" />
              <Tooltip contentStyle={tooltipStyle}
                       formatter={(v, n) => n === 'cumplimiento_pct' ? [`${v}%`, 'Cumplimiento'] : [v, n]} />
              <Line type="monotone" dataKey="cumplimiento_pct" name="Cumplimiento"
                    stroke="#2563eb" strokeWidth={2.5} dot={{ r: 4 }} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </Panel>
      )}

      <div className="grid lg:grid-cols-2 gap-4">

        {/* ── Carga por persona ───────────────────────────────────────────── */}
        <Panel titulo="Carga por persona">
          {d.por_persona.length === 0 ? (
            <p className="text-sm text-slate-400 py-6 text-center">Sin datos.</p>
          ) : (
            <div className="tk-scroll max-h-72 space-y-2 overflow-y-auto pr-1">
              {d.por_persona.map(p => {
                const max = Math.max(...d.por_persona.map(x => x.abiertas), 1);
                return (
                  <div key={p.responsable_id} className="flex items-center gap-2.5">
                    <Avatar nombre={p.persona} size={26} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-medium text-slate-700 truncate">{p.persona}</span>
                        <span className="text-xs text-slate-400 shrink-0">{p.area}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1">
                        <div className="flex-1">
                          <BarraProgreso valor={(p.abiertas / max) * 100} alto="h-1.5" />
                        </div>
                        <span className="text-xs font-semibold text-slate-600 w-6 text-right">{p.abiertas}</span>
                        {p.vencidas > 0 && (
                          <span className="text-xs font-semibold text-rose-600 shrink-0">
                            {p.vencidas} vencida{p.vencidas === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* ── Top vencidas ────────────────────────────────────────────────── */}
        <Panel titulo="Las más atrasadas">
          {d.top_vencidas.length === 0 ? (
            <p className="text-sm text-emerald-600 py-6 text-center font-medium">
              No hay tareas vencidas.
            </p>
          ) : (
            <div className="tk-scroll max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {d.top_vencidas.map(t => (
                <div key={t.id} onClick={() => onAbrirTarea(t.id)}
                  className="tk-card cursor-pointer rounded-xl border border-rose-100 bg-rose-50/50 px-3 py-2.5 hover:border-rose-300 hover:bg-rose-50">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800 truncate">{t.titulo}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {t.responsable_nombre} · {t.area_responsable_nombre} · venció {fmtFechaCorta(t.fecha_limite)}
                      </p>
                    </div>
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-bold text-rose-700 shrink-0">
                      {t.dias_retraso}d
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

function CuadresKpi({ usuarios }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/80 via-white to-violet-50/60 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-100 px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 p-2 text-white shadow-md shadow-indigo-200">
              <Target size={17} />
            </div>
            <h2 className="font-bold text-slate-800">KPI · Cuadre de indicadores</h2>
          </div>
          <p className="mt-1 pl-10 text-xs text-slate-500">Control diario de los cortes 08:30 · 13:00 · 16:30</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-indigo-600 ring-1 ring-indigo-100">
          <Users size={13} /> {usuarios.length} responsables
        </span>
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-2">
        {usuarios.map(u => {
          const pct = u.cumplimiento_pct;
          const tono = pct === null ? 'text-slate-500' : pct >= 90 ? 'text-emerald-600' : pct >= 70 ? 'text-amber-600' : 'text-rose-600';
          return (
            <article key={u.usuario} className="rounded-2xl border border-white bg-white/90 p-4 shadow-sm ring-1 ring-slate-100">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar nombre={u.persona} size={38} />
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-800">{u.persona}</p>
                    <p className="text-xs font-medium text-slate-400">@{u.usuario} · {u.empresa}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className={`text-2xl font-black tabular-nums ${tono}`}>{pct === null ? '—' : `${pct}%`}</p>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">A tiempo</p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-4 gap-2">
                <MiniDato label="Realizados" valor={u.completadas} tono="emerald" />
                <MiniDato label="A tiempo" valor={u.a_tiempo} tono="blue" />
                <MiniDato label="Tarde" valor={u.tarde} tono="amber" />
                <MiniDato label="Vencidos" valor={u.vencidas} tono="rose" />
              </div>

              <div className="mt-4 border-t border-slate-100 pt-3">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">Cuadres de hoy</p>
                <div className="grid grid-cols-3 gap-2">
                  {u.hoy.map(t => <HorarioCuadre key={t.id} tarea={t} />)}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function MiniDato({ label, valor, tono }) {
  const estilos = {
    emerald: 'bg-emerald-50 text-emerald-700', blue: 'bg-blue-50 text-blue-700',
    amber: 'bg-amber-50 text-amber-700', rose: 'bg-rose-50 text-rose-700',
  };
  return <div className={`rounded-xl px-2 py-2 text-center ${estilos[tono]}`}>
    <p className="text-lg font-black tabular-nums">{valor}</p>
    <p className="truncate text-[9px] font-semibold uppercase tracking-wide opacity-75">{label}</p>
  </div>;
}

function HorarioCuadre({ tarea }) {
  const completada = tarea.estado === 'COMPLETADA';
  const vencida = tarea.vencida_por_hora && !completada;
  const clase = completada
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : vencida ? 'border-rose-200 bg-rose-50 text-rose-700'
      : 'border-slate-200 bg-slate-50 text-slate-600';
  const Icono = completada ? CheckCircle2 : vencida ? AlertTriangle : TimerReset;
  return (
    <div className={`rounded-xl border px-2 py-2 text-center ${clase}`} title={tarea.codigo}>
      {createElement(Icono, { size: 14, className: 'mx-auto mb-1' })}
      <p className="text-sm font-bold tabular-nums">{String(tarea.hora_limite).slice(0, 5)}</p>
      <p className="text-[9px] font-semibold uppercase">{completada ? 'Realizado' : vencida ? 'Vencido' : 'Pendiente'}</p>
    </div>
  );
}

const tooltipStyle = {
  borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 12,
  boxShadow: '0 4px 16px rgba(15,23,42,.08)',
};

const TONOS = {
  emerald: { texto: 'text-emerald-600', pill: 'from-emerald-500 to-teal-500 shadow-emerald-100' },
  blue:    { texto: 'text-blue-600',    pill: 'from-blue-500 to-violet-500 shadow-blue-100'     },
  amber:   { texto: 'text-amber-600',   pill: 'from-amber-500 to-orange-500 shadow-amber-100'   },
  rose:    { texto: 'text-rose-600',    pill: 'from-rose-500 to-red-500 shadow-rose-100'        },
  slate:   { texto: 'text-slate-600',   pill: 'from-slate-500 to-slate-600 shadow-slate-100'    },
};

function Kpi({ label, valor, detalle, icono: Icono, tono }) {
  const t = TONOS[tono] || TONOS.slate;
  return (
    <div className="tk-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <div className={`rounded-xl bg-gradient-to-br ${t.pill} p-2 text-white shadow-md`}>
          {createElement(Icono, { size: 14 })}
        </div>
      </div>
      <p className={`mt-2 text-3xl font-bold tabular-nums ${t.texto}`}>{valor}</p>
      {detalle && <p className="mt-1 text-xs text-slate-400">{detalle}</p>}
    </div>
  );
}

function Panel({ titulo, subtitulo, children, className = '' }) {
  return (
    <div className={`tk-fade-up rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>
      <h3 className="text-sm font-bold text-slate-700">{titulo}</h3>
      {subtitulo && <p className="mt-0.5 mb-2 text-xs text-slate-400">{subtitulo}</p>}
      <div className={subtitulo ? '' : 'mt-3'}>{children}</div>
    </div>
  );
}
