import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import * as XLSX from 'xlsx';
import { repartoRequest, hoyEc } from './api';

const etiquetaHora = (h) => `${String(h).padStart(2, '0')}:00`;

export default function ReporteReparto({ empresa = 'novonet' }) {
  const [fecha, setFecha] = useState(hoyEc);
  const [datos, setDatos] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hora, setHora] = useState(null);        // hora seleccionada en el gráfico
  const [asesor, setAsesor] = useState('');      // asesor seleccionado en la tabla
  const [detalleAsesorPopup, setDetalleAsesorPopup] = useState('');

  const consultar = useCallback(async () => {
    setBusy(true); setError('');
    try { setDatos(await repartoRequest(`/reparto/reporte?fecha=${fecha}`, {}, empresa)); setHora(null); setAsesor(''); setDetalleAsesorPopup(''); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }, [fecha, empresa]);
  useEffect(() => { consultar(); }, [consultar]);
  useEffect(() => {
    if (!detalleAsesorPopup) return undefined;
    const cerrarConEscape = (e) => { if (e.key === 'Escape') setDetalleAsesorPopup(''); };
    const overflowAnterior = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', cerrarConEscape);
    return () => {
      document.body.style.overflow = overflowAnterior;
      window.removeEventListener('keydown', cerrarConEscape);
    };
  }, [detalleAsesorPopup]);

  const todos = datos?.detalle || [];
  const detalle = todos.filter((d) => d.vigente !== false);          // lo que cuenta en el cupo
  const esHumano = (d) => d.origen === 'humano';

  const porHora = useMemo(() => {
    const sin = new Map((datos?.sin_repartir || []).map((r) => [r.hora, r.total]));
    const horas = [...detalle.map((d) => d.hora), ...sin.keys()];
    if (!horas.length) return [];
    const desde = Math.min(7, ...horas), hasta = Math.max(19, ...horas);
    return Array.from({ length: hasta - desde + 1 }, (_, i) => {
      const h = desde + i;
      return { hora: h, label: etiquetaHora(h), Bot: detalle.filter((d) => d.hora === h && !esHumano(d)).length, Humano: detalle.filter((d) => d.hora === h && esHumano(d)).length, 'A la estación': sin.get(h) || 0 };
    });
  }, [detalle, datos]);

  const porAsesorAsignaciones = useMemo(() => {
    const m = new Map();
    detalle.forEach((d) => {
      const x = m.get(d.asesor_asignado) || { nombre: d.asesor_asignado, total: 0, bot: 0, humano: 0, primero: d.hora_texto, ultimo: d.hora_texto };
      x.total += 1; if (esHumano(d)) x.humano += 1; else x.bot += 1; x.ultimo = d.hora_texto; m.set(d.asesor_asignado, x);
    });
    return [...m.values()].sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'));
  }, [detalle]);
  const porAsesor = datos?.cierre_asesores || porAsesorAsignaciones.map((a) => ({ ...a, total_asignados: a.total }));

  const filtrados = todos.filter((d) => (hora === null || d.hora === hora) && (!asesor || d.asesor_asignado === asesor));
  const detallePopup = todos.filter((d) => d.asesor_asignado === detalleAsesorPopup);
  const totalSin = (datos?.sin_repartir || []).reduce((a, r) => a + r.total, 0);
  const max = porAsesor[0]?.total_asignados || 0, min = porAsesor.length ? porAsesor[porAsesor.length - 1].total_asignados : 0;

  const exportarExcel = () => {
    const filas = porAsesor.map((a) => ({
      Fecha: fecha, Asesor: a.asesor || a.nombre, 'Cupo diario': a.permitidos ?? '',
      'Total asignados': a.total_asignados ?? 0, Bot: a.bot ?? 0, Humano: a.humano ?? 0,
      Gestionables: a.gestionables ?? 0, ATC: a.atc ?? 0,
      [`Vencidos +${datos?.plazo_horas ?? 8}h`]: a.vencidos ?? 0,
      'Ingresos Jot': a.ingresos_jot ?? '', 'Meta Jot': a.meta_jot ?? '',
      'Dup/Reg/Rmk': a.dup_reg_rmk ?? 0, Disponibles: a.disponibles ?? '',
      'Primera entrega': a.primero || '', 'Última entrega': a.ultimo || '',
    }));
    const hoja = XLSX.utils.json_to_sheet(filas);
    hoja['!cols'] = Object.keys(filas[0] || { Asesor: '' }).map((k) => ({ wch: k === 'Asesor' ? 38 : Math.max(12, k.length + 2) }));
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, hoja, 'Cierre por asesor');
    XLSX.writeFile(libro, `Cierre_Gestionables_${empresa.toUpperCase()}_${fecha}.xlsx`);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-sm font-medium text-slate-700">Fecha <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="ml-2 rounded-lg border p-2" /></label>
        <button onClick={consultar} disabled={busy} className="rounded-lg border px-3 py-2 text-sm">{busy ? 'Consultando…' : 'Actualizar'}</button>
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Entregados por el bot', detalle.filter((d) => !esHumano(d)).length],
          ['Entregados por un humano', detalle.filter(esHumano).length],
          ['Diferencia máx. entre asesores', porAsesor.length ? max - min : '—'],
          ['Pasaron por la estación', totalSin],
        ].map(([t, v]) => (
          <div key={t} className="rounded-2xl border bg-white p-4"><p className="text-sm text-slate-500">{t}</p><p className="text-3xl font-bold tabular-nums text-slate-800">{v}</p></div>
        ))}
      </div>
      {porAsesor.length > 0 && <p className="text-sm text-slate-500">Si el reparto está parejo, la diferencia entre el asesor que más recibió y el que menos recibió es 0 o 1 (salvo cupos distintos o quien entró más tarde).</p>}

      <div className="rounded-2xl border bg-white p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold text-slate-800">Cierre del día por asesor</h2><p className="text-sm text-slate-500">Estado final de reparto, gestión y ventas para la fecha seleccionada. Haz clic en un asesor para filtrar el detalle.</p></div>
          <button onClick={exportarExcel} disabled={!porAsesor.length} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">⬇ Descargar Excel</button>
        </div>
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full whitespace-nowrap text-sm">
            <thead><tr className="border-b text-left text-slate-500">
              {['Asesor','Cupo','Total asignados','Bot','Humano','Gestionables','ATC',`Vencidos +${datos?.plazo_horas ?? 8}h`,'Ingresos Jot','Dup/Reg/Rmk','Disponibles','Primero','Último'].map((h) => <th key={h} className={`p-2 ${h === 'Asesor' ? '' : 'text-center'}`}>{h}</th>)}
            </tr></thead>
            <tbody>{porAsesor.map((a) => {
              const nombre = a.asesor || a.nombre;
              return <tr key={nombre} onClick={() => { setAsesor(nombre); setHora(null); setDetalleAsesorPopup(nombre); }} className={`cursor-pointer border-b hover:bg-blue-50 ${asesor === nombre ? 'bg-blue-50 font-semibold' : ''}`}>
                <td className="p-2 font-medium">{nombre}</td><td className="p-2 text-center">{a.permitidos ?? '—'}</td><td className="p-2 text-center font-bold">{a.total_asignados ?? 0}</td><td className="p-2 text-center">{a.bot ?? 0}</td><td className="p-2 text-center text-violet-700">{a.humano ?? 0}</td><td className="p-2 text-center font-semibold text-emerald-700">{a.gestionables ?? '—'}</td><td className="p-2 text-center">{a.atc ?? '—'}</td><td className="p-2 text-center">{a.vencidos ?? '—'}</td><td className="p-2 text-center font-semibold text-blue-700">{a.ingresos_jot ?? '—'}{a.meta_jot != null ? ` / ${a.meta_jot}` : ''}</td><td className="p-2 text-center text-amber-700">{a.dup_reg_rmk ?? '—'}</td><td className="p-2 text-center">{a.disponibles ?? '—'}</td><td className="p-2 text-center">{a.primero || '—'}</td><td className="p-2 text-center">{a.ultimo || '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </div>

      <div className="rounded-2xl border bg-white p-5">
        <h2 className="text-lg font-bold text-slate-800">Leads por hora</h2>
        <p className="mb-3 text-sm text-slate-500">Azul: entregados por el bot. Morado: asignados a mano por un humano. Naranja: llegaron y esperaron en la estación. Haz clic en una barra para ver los leads entregados en esa hora.</p>
        {!porHora.length ? <p className="text-slate-500">{busy ? 'Cargando…' : 'No hubo reparto en esta fecha.'}</p> : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={porHora} onClick={(e) => { const fila = e?.activeIndex != null ? porHora[Number(e.activeIndex)] : porHora.find((x) => x.label === e?.activeLabel); if (fila) setHora(hora === fila.hora ? null : fila.hora); }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                <Tooltip cursor={{ fill: 'rgba(59,130,246,0.08)' }} />
                <Legend />
                <Bar dataKey="Bot" stackId="a" fill="#3b82f6" cursor="pointer" />
                <Bar dataKey="Humano" stackId="a" fill="#8b5cf6" radius={[4, 4, 0, 0]} cursor="pointer" />
                <Bar dataKey="A la estación" stackId="b" fill="#f59e0b" radius={[4, 4, 0, 0]} cursor="pointer" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="rounded-2xl border bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-slate-800">Detalle de leads</h2>
            {(hora !== null || asesor) && <button onClick={() => { setHora(null); setAsesor(''); }} className="text-sm font-medium text-blue-700">Quitar filtros</button>}
          </div>
          <p className="mb-2 text-sm text-slate-500">
            {filtrados.length} leads{hora !== null ? ` · ${etiquetaHora(hora)}` : ''}{asesor ? ` · ${asesor}` : ''}
          </p>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-left text-slate-500"><th className="p-2">Hora</th><th className="p-2">Lead</th><th className="p-2">Asignado a</th><th className="p-2 text-center">Su lead n.º</th><th className="p-2">Vía</th></tr></thead>
              <tbody>{[...filtrados].reverse().map((d) => ( /* más reciente primero */
                <tr key={`${d.bitrix_deal_id}-${d.origen}-${d.asesor_asignado}`} className={`border-b ${d.vigente === false ? 'text-slate-400 line-through decoration-slate-300' : ''}`}>
                  <td className="p-2 tabular-nums">{d.hora_texto}</td>
                  <td className="p-2 tabular-nums">{d.bitrix_deal_id}</td>
                  <td className="p-2">{d.asesor_asignado}</td>
                  <td className="p-2 text-center tabular-nums">{d.ronda}</td>
                  <td className="p-2">
                    {d.origen === 'humano' ? <span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs text-violet-700">Humano</span>
                      : d.origen === 'cola' ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Bot · desde estación</span>
                      : 'Bot'}
                    {d.vigente === false && <span className="ml-1 text-xs no-underline">→ reasignado a {d.reasignado_a || 'otro'}</span>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
      </div>

      {detalleAsesorPopup && createPortal((
        <div role="dialog" aria-modal="true" aria-label={`Detalle de leads de ${detalleAsesorPopup}`} onClick={() => setDetalleAsesorPopup('')} className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <div onClick={(e) => e.stopPropagation()} className="flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b px-5 py-4">
              <div><h2 className="text-xl font-bold text-slate-800">Detalle de leads</h2><p className="text-sm text-slate-500">{detalleAsesorPopup} · {fecha} · {detallePopup.length} asignaciones</p></div>
              <button onClick={() => setDetalleAsesorPopup('')} aria-label="Cerrar detalle" className="rounded-lg border px-3 py-2 font-bold text-slate-600 hover:bg-slate-50">✕</button>
            </div>
            <div className="overflow-auto p-5">
              {!detallePopup.length ? <p className="text-slate-500">No hay asignaciones para este asesor en la fecha seleccionada.</p> : (
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-white"><tr className="border-b text-left text-slate-500"><th className="p-2">Hora</th><th className="p-2">Lead</th><th className="p-2">Asignado a</th><th className="p-2 text-center">Su lead n.º</th><th className="p-2">Vía</th><th className="p-2">Estado</th></tr></thead>
                  <tbody>{[...detallePopup].reverse().map((d) => (
                    <tr key={`${d.bitrix_deal_id}-${d.origen}-${d.hora_texto}`} className={`border-b ${d.vigente === false ? 'text-slate-400' : ''}`}>
                      <td className="p-2 tabular-nums">{d.hora_texto}</td><td className="p-2 tabular-nums">{d.bitrix_deal_id}</td><td className="p-2">{d.asesor_asignado}</td><td className="p-2 text-center tabular-nums">{d.ronda}</td>
                      <td className="p-2">{d.origen === 'humano' ? 'Humano' : d.origen === 'cola' ? 'Bot · desde estación' : 'Bot'}</td>
                      <td className="p-2">{d.vigente === false ? `Reasignado a ${d.reasignado_a || 'otro asesor'}` : 'Vigente'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      ), document.body)}

      {datos?.eventos?.length > 0 && (
        <div className="rounded-2xl border bg-white p-5">
          <h2 className="mb-2 text-lg font-bold text-slate-800">Cambios del día</h2>
          <ul className="space-y-1 text-sm text-slate-600">{datos.eventos.map((e, i) => (
            <li key={i}><span className="tabular-nums">{e.hora_texto}</span> · {e.usuario || 'Alguien'} {e.campo === 'activo' ? (e.valor ? 'encendió' : 'apagó') + ' el reparto' : (e.valor ? 'activó' : 'desactivó') + ' "solo asesores en línea"'}</li>
          ))}</ul>
        </div>
      )}
    </div>
  );
}
