/**
 * Tarjeta de tarea para la bandeja "Mis Tareas".
 * Permite cambiar el estado sin abrir el detalle.
 */

import { useState } from 'react';
import { MessageSquare, GitBranch, ChevronDown, Calendar, Circle, CheckCircle2, Loader2, Repeat2, Clock3 } from 'lucide-react';
import {
  PrioridadBadge, TipoBadge, AreaChip, VencimientoBadge,
  Avatar, fmtFechaCorta, ESTADO_UI, EmpresaBadge, BarraProgreso,
} from './ui';
import './tareas.css';

const TRANSICIONES_RAPIDAS = {
  PENDIENTE:   [{ a: 'EN_PROCESO',  texto: 'Iniciar' }],
  EN_PROCESO:  [{ a: 'EN_REVISION', texto: 'Enviar a revisión' }],
  EN_REVISION: [
    { a: 'COMPLETADA', texto: 'Aprobar y completar' },
    { a: 'EN_PROCESO', texto: 'Devolver para corregir' },
  ],
  COMPLETADA:  [{ a: 'EN_PROCESO', texto: 'Reabrir' }],
  CANCELADA:   [{ a: 'PENDIENTE',  texto: 'Reactivar' }],
};

export default function TareaCard({ tarea, onAbrir, onCambiarEstado, onCompletarRecurrente, yoId }) {
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const soyResponsable = String(tarea.responsable_id) === String(yoId);
  const soySolicitante = String(tarea.solicitante_id) === String(yoId);

  // Solo ofrecemos los atajos que este usuario realmente puede ejecutar.
  const opciones = (TRANSICIONES_RAPIDAS[tarea.estado] || []).filter(o => {
    if (tarea.estado === 'EN_REVISION') return soySolicitante;
    if (tarea.estado === 'COMPLETADA')  return soySolicitante;
    if (o.a === 'EN_REVISION')          return soyResponsable;
    return soyResponsable || soySolicitante;
  });

  async function ejecutar(estado) {
    setMenuAbierto(false);
    setOcupado(true);
    try { await onCambiarEstado(tarea.id, estado); }
    finally { setOcupado(false); }
  }

  async function completar(e) {
    e.stopPropagation();
    setOcupado(true);
    try { await onCompletarRecurrente(tarea); }
    finally { setOcupado(false); }
  }

  const cerrada = ['COMPLETADA', 'CANCELADA'].includes(tarea.estado);

  return (
    <div
      className={`tk-card group relative overflow-hidden rounded-xl border bg-white p-4 shadow-sm hover:shadow-lg
        ${tarea.esta_vencida ? 'border-rose-200' : 'border-slate-200 hover:border-blue-300'}
        ${cerrada ? 'opacity-70' : ''}`}
    >
      {/* Franja de prioridad a la izquierda */}
      {!cerrada && (tarea.prioridad === 'URGENTE' || tarea.prioridad === 'ALTA') && (
        <span
          className={`absolute inset-y-0 left-0 w-1 ${tarea.prioridad === 'URGENTE' ? 'bg-rose-500' : 'bg-orange-400'}`}
        />
      )}

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1 cursor-pointer" onClick={() => onAbrir(tarea.id)}>
          <div className="flex items-center gap-2 flex-wrap mb-1.5">
            {tarea.recurrencia_id && (
              <button onClick={completar} disabled={ocupado || cerrada}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-60"
                title="Marcar el cuadre de hoy como completado">
                {ocupado ? <Loader2 size={15} className="animate-spin" />
                  : cerrada ? <CheckCircle2 size={15} /> : <Circle size={15} />}
                {cerrada ? 'Completada' : 'Completar'}
              </button>
            )}
            <TipoBadge tipo={tarea.tipo} />
            <EmpresaBadge empresa={tarea.empresa} />
            <span className="text-[11px] font-mono text-slate-400">{tarea.codigo}</span>
            <PrioridadBadge prioridad={tarea.prioridad} />
            <VencimientoBadge tarea={tarea} />
            {tarea.recurrencia_id && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-600">
                <Repeat2 size={11} /> Lun–Vie
                {tarea.hora_limite && <><Clock3 size={11} className="ml-1" />{String(tarea.hora_limite).slice(0, 5)}</>}
              </span>
            )}
          </div>

          <h3 className={`font-semibold leading-snug transition-colors ${cerrada ? 'text-slate-500 line-through' : 'text-slate-800 group-hover:text-blue-700'}`}>
            {tarea.titulo}
          </h3>

          <div className="flex items-center gap-3 mt-2 text-xs text-slate-500 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <Calendar size={12} />
              {fmtFechaCorta(tarea.fecha_limite)}
            </span>

            {soyResponsable ? (
              <span>Pidió: <strong className="text-slate-600">{tarea.solicitante_nombre}</strong></span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Avatar nombre={tarea.responsable_nombre} size={18} />
                {tarea.responsable_nombre}
              </span>
            )}

            {tarea.total_subtareas > 0 && (
              <span className="inline-flex items-center gap-1">
                <GitBranch size={12} />
                {tarea.total_subtareas - tarea.subtareas_abiertas}/{tarea.total_subtareas}
              </span>
            )}

            {tarea.total_comentarios > 0 && (
              <span className="inline-flex items-center gap-1">
                <MessageSquare size={12} />
                {tarea.total_comentarios}
              </span>
            )}
          </div>

          {(tarea.areas_involucradas?.length > 0 || tarea.area_responsable_nombre) && (
            <div className="flex items-center gap-1.5 mt-2 flex-wrap">
              {tarea.area_responsable_nombre && (
                <AreaChip nombre={tarea.area_responsable_nombre} color={tarea.area_responsable_color} />
              )}
              {(tarea.areas_involucradas || []).map(a => (
                <AreaChip key={a.id} nombre={a.nombre} color={a.color} />
              ))}
            </div>
          )}
        </div>

        {/* Cambio de estado rápido */}
        <div className="relative shrink-0">
          <button
            onClick={() => opciones.length > 0 && setMenuAbierto(v => !v)}
            disabled={ocupado || opciones.length === 0}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition
              ${ESTADO_UI[tarea.estado]?.clase}
              ${opciones.length > 0 ? 'hover:brightness-95 cursor-pointer' : 'cursor-default'}
              ${ocupado ? 'opacity-50' : ''}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${ESTADO_UI[tarea.estado]?.punto}`} />
            {ESTADO_UI[tarea.estado]?.label}
            {opciones.length > 0 && <ChevronDown size={13} />}
          </button>

          {menuAbierto && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuAbierto(false)} />
              <div className="tk-pop absolute right-0 top-full mt-1 z-20 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                {opciones.map(o => (
                  <button
                    key={o.a}
                    onClick={() => ejecutar(o.a)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-blue-50 hover:text-blue-800"
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${ESTADO_UI[o.a]?.punto}`} />
                    {o.texto}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {tarea.progreso > 0 && tarea.progreso < 100 && (
        <div className="mt-3 flex items-center gap-2">
          <BarraProgreso valor={tarea.progreso} alto="h-1.5" />
          <span className="shrink-0 text-[11px] font-semibold tabular-nums text-slate-400">{tarea.progreso}%</span>
        </div>
      )}
    </div>
  );
}
