import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, CheckCircle2, ClipboardList, Download, Eye, Search, Users } from 'lucide-react';
import * as XLSX from 'xlsx';
import { evaluacionesApi } from '../../hooks/useEvaluaciones';
import { ErrorBox, SkeletonFilas, Vacio } from './ui';

const fecha = (valor) => new Intl.DateTimeFormat('es-EC', {
  day: '2-digit', month: '2-digit', year: 'numeric',
}).format(new Date(valor));

const puedeDescargarReporte = () => {
  try {
    const perfil = JSON.parse(localStorage.getItem('userProfile') || localStorage.getItem('user') || '{}');
    const login = String(perfil?.usuario || perfil?.username || '').trim().toLowerCase();
    const rol = String(perfil?.perfil || '').trim().toUpperCase();
    return login === 'coordinadorth' || rol === 'ADMINISTRADOR';
  } catch {
    return false;
  }
};

export default function SeguimientoPanel({ onRevisar }) {
  const [pruebas, setPruebas] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const puedeDescargar = useMemo(puedeDescargarReporte, []);

  const cargar = useCallback(async () => {
    setCargando(true); setError('');
    try { setPruebas((await evaluacionesApi.seguimiento()).data || []); }
    catch (e) { setError(e.message); }
    finally { setCargando(false); }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const usuariosTodos = useMemo(() => {
    const unicos = new Map();
    pruebas.forEach(prueba => prueba.resultados.forEach(resultado => {
      if (resultado.activo !== true) return;
      if (!unicos.has(resultado.usuarioId)) unicos.set(resultado.usuarioId, {
        id: resultado.usuarioId, nombre: resultado.nombre, usuario: resultado.usuario, empresa: resultado.empresa,
      });
    }));
    return [...unicos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }, [pruebas]);

  const usuarios = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return usuariosTodos.filter(u => !q || `${u.nombre} ${u.usuario} ${u.empresa}`.toLowerCase().includes(q));
  }, [usuariosTodos, busqueda]);

  const resultadosPorPrueba = useMemo(() => new Map(pruebas.map(prueba => [
    prueba.id, new Map(prueba.resultados.map(resultado => [resultado.usuarioId, resultado])),
  ])), [pruebas]);

  const respondidas = pruebas.reduce((s, p) => s + p.resultados.filter(r => r.respondida).length, 0);
  const aprobadas = pruebas.reduce((s, p) => s + p.resultados.filter(r => r.aprobado).length, 0);

  const descargarReporte = () => {
    const resumen = usuariosTodos.map(usuario => {
      const fila = { Usuario: usuario.nombre, Login: usuario.usuario, Empresa: usuario.empresa };
      pruebas.forEach((prueba, indice) => {
        const resultado = resultadosPorPrueba.get(prueba.id)?.get(usuario.id);
        fila[`Prueba ${indice + 1}: ${prueba.titulo}`] = resultado?.respondida
          ? `${resultado.correctas}/${resultado.totalPreguntas} - ${resultado.aprobado ? 'APROBÓ' : 'NO APROBÓ'}`
          : 'PENDIENTE';
      });
      return fila;
    });

    const detalle = pruebas.flatMap((prueba, indice) => usuariosTodos.map(usuario => {
      const resultado = resultadosPorPrueba.get(prueba.id)?.get(usuario.id);
      return {
        Usuario: usuario.nombre,
        Login: usuario.usuario,
        Empresa: usuario.empresa,
        Prueba: indice + 1,
        Evaluación: prueba.titulo,
        'Fecha de carga': fecha(prueba.cargadaEn),
        Estado: resultado?.respondida ? (resultado.aprobado ? 'APROBÓ' : 'NO APROBÓ') : 'PENDIENTE',
        Correctas: resultado?.respondida ? resultado.correctas : '',
        'Total preguntas': resultado?.respondida ? resultado.totalPreguntas : '',
      };
    }));

    const libro = XLSX.utils.book_new();
    const hojaResumen = XLSX.utils.json_to_sheet(resumen);
    hojaResumen['!cols'] = [{ wch: 38 }, { wch: 20 }, { wch: 14 }, ...pruebas.map(() => ({ wch: 32 }))];
    const hojaDetalle = XLSX.utils.json_to_sheet(detalle);
    hojaDetalle['!cols'] = [{ wch: 38 }, { wch: 20 }, { wch: 14 }, { wch: 9 }, { wch: 42 }, { wch: 16 }, { wch: 14 }, { wch: 11 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(libro, hojaResumen, 'Matriz');
    XLSX.utils.book_append_sheet(libro, hojaDetalle, 'Detalle');
    XLSX.writeFile(libro, `Reporte_Evaluaciones_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const verCertificado = async (evaluacionId, usuarioId) => {
    const ventana = window.open('about:blank', '_blank');
    if (ventana) ventana.opener = null;
    try {
      const blob = await evaluacionesApi.certificadoUsuario(evaluacionId, usuarioId);
      const url = URL.createObjectURL(blob);
      if (ventana) ventana.location.href = url;
      else window.open(url, '_blank', 'noopener,noreferrer');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      if (ventana) ventana.close();
      window.alert(e.message || 'No se pudo abrir el certificado');
    }
  };

  if (cargando) return <SkeletonFilas cantidad={8} />;
  if (error) return <ErrorBox error={error} onReintentar={cargar} />;
  if (!pruebas.length) return <Vacio titulo="Todavía no hay pruebas cargadas" texto="Las evaluaciones aparecerán aquí con la fecha y los resultados del equipo." />;

  return <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-3">
      <Resumen icono={ClipboardList} etiqueta="Pruebas cargadas" valor={pruebas.length} tono="indigo" />
      <Resumen icono={Users} etiqueta="Usuarios" valor={usuariosTodos.length} tono="blue" />
      <Resumen icono={CheckCircle2} etiqueta="Aprobaciones" valor={`${aprobadas} de ${respondidas}`} tono="emerald" />
    </div>

    <div className="flex flex-wrap items-center gap-3">
      <div className="relative w-full max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><input value={busqueda} onChange={e => setBusqueda(e.target.value)} placeholder="Buscar usuario…" className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></div>
      {puedeDescargar && <button type="button" onClick={descargarReporte} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-100"><Download className="h-4 w-4" />Descargar reporte Excel</button>}
    </div>

    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">Matriz de resultados</h2><p className="mt-0.5 text-xs text-slate-500">Haz clic en una nota para abrir la prueba respondida.</p></div>
      <div className="eva-scroll max-h-[65vh] overflow-auto">
        <table className="min-w-max border-separate border-spacing-0 text-sm">
          <thead className="sticky top-0 z-20"><tr>
            <th className="sticky left-0 z-30 min-w-64 border-b border-r border-slate-200 bg-slate-100 px-5 py-4 text-left text-xs font-black uppercase tracking-wide text-slate-600">Usuario</th>
            {pruebas.map((prueba, indice) => <th key={prueba.id} className="min-w-44 max-w-52 border-b border-r border-slate-200 bg-slate-100 px-4 py-3 text-center align-top"><span className="mb-1 block text-[10px] font-black uppercase tracking-wider text-indigo-600">Prueba {indice + 1}</span><span className="block line-clamp-2 text-xs font-bold leading-snug text-slate-800" title={prueba.titulo}>{prueba.titulo}</span><span className="mt-2 inline-block rounded-full bg-white px-2 py-1 text-[10px] font-bold text-slate-500 ring-1 ring-slate-200">{fecha(prueba.cargadaEn)}</span></th>)}
          </tr></thead>
          <tbody>{usuarios.map((usuario, fila) => <tr key={usuario.id} className={fila % 2 ? 'bg-slate-50/50' : 'bg-white'}>
            <th className={`sticky left-0 z-10 border-b border-r border-slate-200 px-5 py-3 text-left ${fila % 2 ? 'bg-slate-50' : 'bg-white'}`}><span className="block font-bold text-slate-800">{usuario.nombre}</span><span className="block text-[11px] font-normal text-slate-400">{usuario.usuario} · {usuario.empresa}</span></th>
            {pruebas.map(prueba => {
              const resultado = resultadosPorPrueba.get(prueba.id)?.get(usuario.id);
              if (!resultado?.respondida) return <td key={prueba.id} className="border-b border-r border-slate-200 px-4 py-3 text-center"><span className="inline-flex rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-400">Pendiente</span></td>;
              return <td key={prueba.id} className="border-b border-r border-slate-200 px-3 py-3 text-center">
                <div className="flex flex-col items-center gap-2">
                  <span className={`inline-flex min-w-16 items-center justify-center rounded-lg px-3 py-1.5 text-sm font-black tabular-nums ring-1 ${resultado.aprobado ? 'bg-emerald-100 text-emerald-700 ring-emerald-200' : 'bg-rose-100 text-rose-700 ring-rose-200'}`}>{resultado.correctas}/{resultado.totalPreguntas}</span>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    <button type="button" onClick={() => onRevisar({ evaluacionId: prueba.id, usuarioId: usuario.id })} title={`Ver evaluación de ${usuario.nombre}`} className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2 py-1 text-[10px] font-bold text-indigo-700 ring-1 ring-indigo-200 transition hover:bg-indigo-100 focus:outline-none focus:ring-2 focus:ring-indigo-300"><Eye className="h-3 w-3"/>Ver evaluación</button>
                    <button type="button" disabled={!resultado.aprobado} onClick={() => verCertificado(prueba.id, usuario.id)} title={resultado.aprobado ? `Ver certificado de ${usuario.nombre}` : 'Disponible únicamente al aprobar'} className="inline-flex items-center gap-1 rounded-lg bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700 ring-1 ring-amber-200 transition hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-300 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 disabled:ring-slate-200"><Award className="h-3 w-3"/>Ver certificado</button>
                  </div>
                </div>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
        {!usuarios.length && <div className="p-10 text-center text-sm text-slate-400">Ningún usuario coincide con la búsqueda.</div>}
      </div>
    </section>
    <div className="flex flex-wrap gap-4 text-xs font-semibold text-slate-500"><span className="inline-flex items-center gap-2"><i className="h-3 w-3 rounded bg-emerald-400"/>Aprobó</span><span className="inline-flex items-center gap-2"><i className="h-3 w-3 rounded bg-rose-400"/>No aprobó</span><span className="inline-flex items-center gap-2"><i className="h-3 w-3 rounded bg-slate-200"/>Pendiente</span></div>
  </div>;
}

function Resumen({ icono, etiqueta, valor, tono }) {
  const Icono = icono;
  const color = { indigo: 'bg-indigo-50 text-indigo-600', blue: 'bg-blue-50 text-blue-600', emerald: 'bg-emerald-50 text-emerald-600' }[tono];
  return <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><span className={`rounded-xl p-2.5 ${color}`}><Icono size={19}/></span><div><p className="text-xl font-black text-slate-900">{valor}</p><p className="text-xs text-slate-500">{etiqueta}</p></div></div>;
}
