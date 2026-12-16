import { useEffect, useMemo, useState } from 'react';
import { Clock3, Download, Eye, Filter, Info, MessageCircle, Radio, RefreshCw, Search, Users, X } from 'lucide-react';
import { cabecerasSesion } from '../utils/sesion';

const API = import.meta.env.VITE_API_URL || '';
const hoy = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return hoy(d); };
const numero = (v) => Number(v || 0).toLocaleString('es-EC');
const etiquetaFechaLarga = (v) => new Intl.DateTimeFormat('es-EC', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${v}T12:00:00`));
const etiquetaFecha = (v) => new Intl.DateTimeFormat('es-EC', { day: '2-digit', month: 'short' }).format(new Date(`${v}T12:00:00`));

function crearFechas(desde, hasta) {
  const fechas = [], actual = new Date(`${hasta}T12:00:00Z`), fin = new Date(`${desde}T12:00:00Z`);
  while (actual >= fin && fechas.length < 93) { fechas.push(actual.toISOString().slice(0, 10)); actual.setUTCDate(actual.getUTCDate() - 1); }
  return fechas;
}

// Valor de una celda para el CSV: aperturas exactas; en dias previos al
// registro, el minimo confirmado de chats se exporta como ">=N".
function valorCsv(dia) {
  const exactas = Number(dia?.aperturas || 0), hist = Number(dia?.hist || 0);
  if (exactas && hist) return `${exactas} (+ min. ${hist} antes del registro)`;
  if (hist) return `min. ${hist}`;
  return exactas;
}

function exportar(filas, fechas) {
  if (!filas.length) return;
  const datos = [['Bloque', 'Usuario', 'Perfil', 'Cargo', 'Empresa', 'Total', 'Chats antes del registro (minimo)', ...fechas], ...filas.map((f) => [f.bloque, f.nombre || f.usuario, f.perfil, f.cargo, f.empresa, f.total, f.hist, ...fechas.map((d) => valorCsv(f.dias.get(d)))])];
  const csv = datos.map((fila) => fila.map((v) => `"${String(v ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `apertura-chats-${fechas.at(-1)}-${fechas[0]}.csv`; a.click(); URL.revokeObjectURL(url);
}

export default function ReporteAperturaChats() {
  const [filtros, setFiltros] = useState({ desde: haceDias(13), hasta: hoy(), empresa: '' });
  const [datos, setDatos] = useState([]), [buscar, setBuscar] = useState('');
  const [bloque, setBloque] = useState(''), [soloConAperturas, setSoloConAperturas] = useState(false);
  const [usuarioSel, setUsuarioSel] = useState('');
  const [historico, setHistorico] = useState([]), [inicioRegistro, setInicioRegistro] = useState('');
  const [cargando, setCargando] = useState(false), [error, setError] = useState('');
  const [ultimaActualizacion, setUltimaActualizacion] = useState(null);
  const [detalle, setDetalle] = useState(null), [detalleDatos, setDetalleDatos] = useState([]), [detalleHist, setDetalleHist] = useState([]);
  const [cargandoDetalle, setCargandoDetalle] = useState(false), [errorDetalle, setErrorDetalle] = useState('');
  const fechas = useMemo(() => crearFechas(filtros.desde, filtros.hasta), [filtros.desde, filtros.hasta]);

  const cargar = async (filtrosAplicados = filtros, silencioso = false) => {
    if (!silencioso) setCargando(true); setError('');
    try {
      const qs = new URLSearchParams({ desde: filtrosAplicados.desde, hasta: filtrosAplicados.hasta });
      if (filtrosAplicados.empresa) qs.set('empresa', filtrosAplicados.empresa);
      const respuesta = await fetch(`${API}/api/wa/chat-opens/report?${qs}`, { headers: cabecerasSesion() });
      const json = await respuesta.json();
      if (!respuesta.ok || !json.success) throw new Error(json.error || 'No se pudo cargar el reporte');
      setDatos(json.data || []);
      setHistorico(json.historico || []);
      setInicioRegistro(json.inicio_registro || '');
      setUltimaActualizacion(new Date());
    } catch (e) { setError(e.message); } finally { if (!silencioso) setCargando(false); }
  };
  useEffect(() => { cargar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = window.setInterval(() => cargar(filtros, true), 10000);
    return () => window.clearInterval(id);
  }, [filtros.desde, filtros.hasta, filtros.empresa]); // eslint-disable-line react-hooks/exhaustive-deps

  const abrirDetalle = async (fila, fecha) => {
    setDetalle({ usuarioId: fila.usuario_id, usuario: fila.nombre || fila.usuario, fecha });
    setDetalleDatos([]); setDetalleHist([]); setErrorDetalle(''); setCargandoDetalle(true);
    try {
      const qs = new URLSearchParams({ usuario_id: fila.usuario_id, fecha });
      const respuesta = await fetch(`${API}/api/wa/chat-opens/detail?${qs}`, { headers: cabecerasSesion() });
      const json = await respuesta.json();
      if (!respuesta.ok || !json.success) throw new Error(json.error || 'No se pudo cargar el detalle');
      setDetalleDatos(json.data || []);
      setDetalleHist(json.historico || []);
    } catch (e) { setErrorDetalle(e.message); } finally { setCargandoDetalle(false); }
  };

  const todasLasFilas = useMemo(() => {
    const mapa = new Map();
    for (const item of datos) {
      if (!mapa.has(item.usuario_id)) mapa.set(item.usuario_id, { ...item, dias: new Map(), total: 0, unicos: 0, hist: 0 });
      const fila = mapa.get(item.usuario_id);
      if (item.fecha) { fila.dias.set(item.fecha, item); fila.total += Number(item.aperturas || 0); fila.unicos += Number(item.chats_unicos || 0); }
    }
    // Dias anteriores al registro exacto: minimo de chats con huella real.
    for (const h of historico) {
      const fila = mapa.get(h.usuario_id);
      if (!fila || !h.fecha) continue;
      fila.dias.set(h.fecha, { ...(fila.dias.get(h.fecha) || {}), hist: Number(h.chats || 0) });
      fila.hist += Number(h.chats || 0);
    }
    return [...mapa.values()];
  }, [datos, historico]);
  const bloques = useMemo(() => [...new Set(todasLasFilas.map((f) => f.bloque))], [todasLasFilas]);
  const filas = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return todasLasFilas.filter((f) => (!q || `${f.nombre} ${f.usuario} ${f.perfil} ${f.cargo} ${f.empresa} ${f.bloque}`.toLowerCase().includes(q))
      && (!bloque || f.bloque === bloque) && (!usuarioSel || String(f.usuario_id) === usuarioSel)
      && (!soloConAperturas || f.total > 0 || f.hist > 0));
  }, [todasLasFilas, buscar, bloque, usuarioSel, soloConAperturas]);
  const usuariosPorBloque = useMemo(() => { const m = new Map(); for (const f of todasLasFilas) { if (!m.has(f.bloque)) m.set(f.bloque, []); m.get(f.bloque).push(f); } return [...m.entries()]; }, [todasLasFilas]);
  const inicioFecha = inicioRegistro.slice(0, 10);
  const grupos = useMemo(() => { const m = new Map(); for (const f of filas) { if (!m.has(f.bloque)) m.set(f.bloque, []); m.get(f.bloque).push(f); } return [...m.entries()]; }, [filas]);
  // Las tarjetas siguen los filtros (usuario, bloque, búsqueda).
  const total = filas.reduce((s, f) => s + f.total, 0), activos = filas.filter((f) => f.total).length;
  const totalUnicos = filas.reduce((s, f) => s + f.unicos, 0);
  const totalesDia = useMemo(() => new Map(fechas.map((d) => [d, filas.reduce((s, f) => s + Number(f.dias.get(d)?.aperturas || 0), 0)])), [fechas, filas]);
  const totalesHistDia = useMemo(() => new Map(fechas.map((d) => [d, filas.reduce((s, f) => s + Number(f.dias.get(d)?.hist || 0), 0)])), [fechas, filas]);
  const aplicarRango = (dias) => { const nuevos = { ...filtros, desde: haceDias(dias - 1), hasta: hoy() }; setFiltros(nuevos); cargar(nuevos); };

  return <div className="min-h-full bg-slate-50 p-4 sm:p-6 lg:p-8"><div className="mx-auto max-w-[1600px] space-y-5">
    <header className="rounded-3xl bg-gradient-to-br from-slate-950 via-indigo-950 to-blue-800 p-6 text-white shadow-xl sm:p-8"><div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between"><div><div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-bold ring-1 ring-white/20"><Eye size={14} /> Solo administradores</div><h1 className="text-2xl font-black sm:text-4xl">Apertura de chats</h1><p className="mt-2 text-sm text-blue-100">Consulta quién está revisando conversaciones del Inbox y con qué frecuencia.</p><div className="mt-4 flex flex-wrap gap-2"><span className="mr-1 self-center text-xs font-bold text-blue-200">Rangos rápidos:</span>{[[1, 'Hoy'], [7, '7 días'], [14, '14 días'], [30, '30 días']].map(([dias, texto]) => <button key={dias} onClick={() => aplicarRango(dias)} disabled={cargando} className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold ring-1 ring-white/20 transition hover:bg-white/20 disabled:opacity-50">{texto}</button>)}</div></div><div className="grid gap-2 sm:grid-cols-5">
      <label className="text-xs font-bold text-blue-100">Desde<input type="date" value={filtros.desde} onChange={(e) => setFiltros({ ...filtros, desde: e.target.value })} className="mt-1 block w-full rounded-xl border-0 px-3 py-2 text-slate-900" /></label>
      <label className="text-xs font-bold text-blue-100">Hasta<input type="date" value={filtros.hasta} onChange={(e) => setFiltros({ ...filtros, hasta: e.target.value })} className="mt-1 block w-full rounded-xl border-0 px-3 py-2 text-slate-900" /></label>
      <label className="text-xs font-bold text-blue-100">Usuario<select value={usuarioSel} onChange={(e) => setUsuarioSel(e.target.value)} className="mt-1 block w-full rounded-xl border-0 px-3 py-2 text-slate-900" title="Filtrar por usuario"><option value="">Todos</option>{usuariosPorBloque.map(([b, us]) => <optgroup key={b} label={b}>{us.map((u) => <option key={u.usuario_id} value={String(u.usuario_id)}>{u.nombre || u.usuario}</option>)}</optgroup>)}</select></label>
      <label className="text-xs font-bold text-blue-100">Empresa<select value={filtros.empresa} onChange={(e) => setFiltros({ ...filtros, empresa: e.target.value })} className="mt-1 block w-full rounded-xl border-0 px-3 py-2 text-slate-900"><option value="">Todas</option><option>NOVONET</option><option>VELSA</option><option>SEMILLERO</option><option>VENTAENLINEA</option></select></label>
      <button onClick={cargar} disabled={cargando || !filtros.desde || !filtros.hasta || filtros.desde > filtros.hasta} className="mt-auto inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 text-sm font-black text-slate-950 disabled:opacity-50"><RefreshCw size={16} className={cargando ? 'animate-spin' : ''} /> Aplicar</button>
    </div></div></header>
    <section className="grid gap-3 sm:grid-cols-3"><Tarjeta icon={Eye} titulo="Aperturas" valor={total} detalle="Veces que se ingresó a una conversación" color="text-blue-600" /><Tarjeta icon={Users} titulo="Usuarios que abrieron chats" valor={activos} detalle="Personas distintas con al menos una apertura" color="text-emerald-600" /><Tarjeta icon={MessageCircle} titulo="Chats únicos visitados" valor={totalUnicos} detalle="Conversaciones diferentes, sin repetir" color="text-amber-600" /></section>
    <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><Info className="mt-0.5 shrink-0" size={18} /><div><b>Registro exacto desde el {inicioRegistro ? `${etiquetaFechaLarga(inicioFecha)} a las ${inicioRegistro.slice(11, 16)}` : '16 de diciembre de 2026'}.</b> Desde ahí cada apertura queda guardada con su hora. Los refrescos automáticos y recargas del mismo chat no cuentan como apertura.<p className="mt-1 text-xs text-amber-700">Días anteriores (<span className="font-black text-indigo-600">mín. N</span>): mínimo confirmado de chats que la persona abrió ese día, tomado de su última lectura de cada chat y de los mensajes o notas que envió desde el Inbox. Es real pero incompleto: las aperturas repetidas de esos días no se guardaron. <b>—</b> = sin huella registrada.</p></div></div>
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-col gap-3 border-b p-4 xl:flex-row xl:items-center xl:justify-between"><div><div className="flex items-center gap-2"><h2 className="font-black">Detalle diario por usuario</h2><span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-black uppercase tracking-wide text-emerald-700 ring-1 ring-emerald-200"><span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span> En vivo · 10 s</span></div><p className="text-xs text-slate-500">{filas.length} de {todasLasFilas.length} usuarios visibles{ultimaActualizacion ? ` · Actualizado ${ultimaActualizacion.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}</p></div><div className="flex flex-wrap items-center gap-2"><label className="relative"><Search size={16} className="absolute left-3 top-2.5 text-slate-400" /><input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar usuario, cargo o bloque" className="w-64 rounded-xl border py-2 pl-9 pr-3 text-sm outline-none focus:border-blue-400" /></label><label className="relative"><Filter size={15} className="absolute left-3 top-2.5 text-slate-400" /><select value={bloque} onChange={(e) => setBloque(e.target.value)} className="rounded-xl border bg-white py-2 pl-9 pr-8 text-sm"><option value="">Todos los bloques</option>{bloques.map((b) => <option key={b}>{b}</option>)}</select></label><label className="flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold text-slate-600"><input type="checkbox" checked={soloConAperturas} onChange={(e) => setSoloConAperturas(e.target.checked)} className="h-4 w-4 accent-blue-600" /> Solo con aperturas</label><button onClick={() => exportar(filas, fechas)} disabled={!filas.length} className="inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40" title="Descargar las filas visibles en CSV"><Download size={18} /> CSV</button></div></div>
      {error && <div className="m-4 rounded-xl bg-rose-50 p-4 text-sm font-bold text-rose-700">{error}</div>}
      {cargando ? <div className="grid min-h-56 place-items-center text-slate-500"><div className="text-center"><RefreshCw className="mx-auto mb-2 animate-spin" /><p className="text-sm font-semibold">Cargando aperturas…</p></div></div> : <div className="max-w-full overflow-auto"><table className="min-w-max w-full text-sm"><thead className="sticky top-0 z-20 bg-slate-100 text-xs uppercase text-slate-500"><tr><th className="sticky left-0 z-30 min-w-64 bg-slate-100 px-4 py-3 text-left">Usuario</th><th className="px-3 py-3 text-left">Empresa</th><th className="px-3 py-3 text-right">Total</th>{fechas.map((f) => <th key={f} className="min-w-24 px-3 py-3 text-center">{etiquetaFecha(f)}</th>)}</tr></thead><tbody>{filas.length > 0 && <tr className="border-b-2 border-slate-200 bg-slate-800 text-white"><td className="sticky left-0 z-10 bg-slate-800 px-4 py-3 font-black">TOTAL VISIBLE</td><td className="px-3 py-3 text-xs">{filas.length} usuarios</td><td className="px-3 py-3 text-right text-lg font-black">{numero(filas.reduce((s, f) => s + f.total, 0))}</td>{fechas.map((d) => { const exactas = totalesDia.get(d) || 0, hist = totalesHistDia.get(d) || 0; return <td key={d} className="px-3 py-3 text-center font-black">{exactas > 0 || !hist ? (inicioFecha && d < inicioFecha && !hist ? '—' : numero(exactas)) : <span className="text-indigo-200">mín. {numero(hist)}</span>}{exactas > 0 && hist > 0 && <span className="block text-[10px] font-bold text-indigo-200">+ mín. {numero(hist)} antes</span>}</td>; })}</tr>}{grupos.map(([grupo, miembros]) => <Grupo key={grupo} nombre={grupo} filas={miembros} fechas={fechas} inicioFecha={inicioFecha} onDetalle={abrirDetalle} />)}</tbody></table>{!filas.length && <div className="grid min-h-56 place-items-center p-8 text-center text-slate-500"><div><Search className="mx-auto mb-3 text-slate-300" size={32} /><p className="font-bold text-slate-700">No hay usuarios para mostrar</p><p className="mt-1 text-sm">Prueba desactivando “Solo con aperturas” o limpiando los filtros.</p></div></div>}</div>}
    </section>
    {detalle && <ModalDetalle detalle={detalle} datos={detalleDatos} historico={detalleHist} inicioRegistro={inicioRegistro} cargando={cargandoDetalle} error={errorDetalle} onClose={() => setDetalle(null)} />}
  </div></div>;
}

function Tarjeta({ icon: Icon, titulo, valor, detalle, color }) { return <div className="group rounded-2xl border bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"><div className="flex items-start justify-between"><Icon className={color} /><span title={detalle} className="cursor-help text-slate-300 group-hover:text-slate-500"><Info size={16} /></span></div><p className="mt-3 text-xs font-bold uppercase text-slate-500">{titulo}</p><p className="text-3xl font-black">{numero(valor)}</p><p className="mt-1 text-xs text-slate-400">{detalle}</p></div>; }
function Celda({ fila, fecha, inicioFecha, onDetalle }) {
  const dia = fila.dias.get(fecha), exactas = Number(dia?.aperturas || 0), hist = Number(dia?.hist || 0);
  const nombre = fila.nombre || fila.usuario;
  const antesDelRegistro = inicioFecha && fecha < inicioFecha;
  const titulo = exactas
    ? `${nombre}: ${numero(exactas)} aperturas el ${etiquetaFecha(fecha)}${hist ? ` (+ al menos ${numero(hist)} chats antes de iniciar el registro)` : ''}`
    : hist ? `${nombre}: abrió al menos ${numero(hist)} chats el ${etiquetaFecha(fecha)} (mínimo confirmado, antes del registro exacto)`
      : antesDelRegistro ? `Sin huella registrada el ${etiquetaFecha(fecha)}` : `${nombre}: 0 aperturas el ${etiquetaFecha(fecha)}`;
  const boton = (exactas > 0 || hist > 0) && <button onClick={() => onDetalle(fila, fecha)} className={`mt-1 rounded-md border bg-white px-2 py-0.5 text-[10px] font-bold shadow-sm ${exactas ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-100' : 'border-indigo-200 text-indigo-700 hover:bg-indigo-100'}`}>Ver detalle</button>;
  if (exactas) return <td title={titulo} className="bg-emerald-50 px-2 py-2 text-center font-black text-emerald-700"><span className="block text-base">{numero(exactas)}</span>{hist > 0 && <span className="block text-[10px] font-bold text-indigo-500">+ mín. {numero(hist)} antes</span>}{boton}</td>;
  if (hist) return <td title={titulo} className="bg-indigo-50/60 px-2 py-2 text-center font-black text-indigo-600"><span className="block text-base">mín. {numero(hist)}</span>{boton}</td>;
  return <td title={titulo} className="px-2 py-2 text-center font-black text-slate-300"><span className="block text-base">{antesDelRegistro ? '—' : 0}</span></td>;
}
function Grupo({ nombre, filas, fechas, inicioFecha, onDetalle }) { const totalGrupo = filas.reduce((s, f) => s + f.total, 0); return <><tr className="bg-blue-50"><td colSpan={fechas.length + 3} className="px-4 py-2 text-xs font-black uppercase tracking-wider text-blue-800"><div className="sticky left-4 inline-block"><span>{nombre}</span><span className="ml-2 font-semibold text-blue-600">{filas.length} usuarios · {numero(totalGrupo)} {totalGrupo === 1 ? 'apertura' : 'aperturas'}</span></div></td></tr>{filas.map((f) => <tr key={f.usuario_id} className="border-t hover:bg-slate-50"><td className="sticky left-0 bg-white px-4 py-3"><p className="font-bold text-slate-900">{f.nombre || f.usuario}</p><p className="text-xs text-slate-500">{f.perfil}{f.cargo ? ` · ${f.cargo}` : ''}</p></td><td className="px-3 py-3 text-xs font-bold text-slate-500">{f.empresa || '—'}</td><td className="px-3 py-3 text-right text-lg font-black text-blue-700">{numero(f.total)}{f.hist > 0 && <span className="block text-[10px] font-bold text-indigo-500" title="Mínimo de chats confirmados en días anteriores al registro exacto">+ mín. {numero(f.hist)} antes</span>}</td>{fechas.map((d) => <Celda key={d} fila={f} fecha={d} inicioFecha={inicioFecha} onDetalle={onDetalle} />)}</tr>)}</>; }

function tiempoEntre(segundos) {
  if (segundos == null) return 'Primera apertura del día';
  if (segundos < 60) return `${segundos} s desde la anterior`;
  if (segundos < 3600) return `${Math.floor(segundos / 60)} min desde la anterior`;
  return `${Math.floor(segundos / 3600)} h ${Math.floor((segundos % 3600) / 60)} min desde la anterior`;
}

function estadoChat(valor) {
  return ({ active: 'Activo', human: 'Atendido por una persona', human_takeover: 'Atendido por una persona', closed: 'Cerrado' })[valor] || valor || 'Sin estado';
}

function evidencia(h) {
  const partes = [];
  if (h.ultima_apertura) partes.push(`Última vez que lo abrió: ${h.ultima_apertura}`);
  if (h.mensajes) partes.push(`Envió ${h.mensajes} ${h.mensajes === 1 ? 'mensaje' : 'mensajes'}`);
  if (h.notas) partes.push(`${h.notas} ${h.notas === 1 ? 'nota interna' : 'notas internas'}`);
  return partes.join(' · ');
}

function DatosChat({ d }) { return <div className="grid min-w-64 gap-1 text-xs text-slate-600"><p><b>Línea:</b> {d.linea} · {d.linea_telefono}</p><p><b>Responsable:</b> {d.responsable_linea}</p><p><b>Empresa:</b> {d.empresa_linea || '—'}</p><p><b>Estado del chat:</b> {estadoChat(d.estado_chat)}</p>{d.bitrix_id && <p><b>Negociación Bitrix:</b> {d.bitrix_id}</p>}</div>; }

function ModalDetalle({ detalle, datos, historico = [], inicioRegistro, cargando, error, onClose }) {
  const chats = new Set(datos.map((d) => d.conversation_id)).size;
  const soloHistorico = !datos.length && historico.length > 0;
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="max-h-[88vh] w-full max-w-4xl overflow-hidden rounded-3xl bg-white shadow-2xl">
      <header className="flex items-start justify-between bg-gradient-to-r from-slate-950 to-blue-900 p-5 text-white"><div><div className="mb-2 inline-flex items-center gap-2 rounded-full bg-emerald-400/15 px-2.5 py-1 text-xs font-bold text-emerald-200"><Radio size={13} /> Detalle de aperturas</div><h2 className="text-xl font-black">{detalle.usuario}</h2><p className="mt-1 text-sm text-blue-100">{new Intl.DateTimeFormat('es-EC', { dateStyle: 'full' }).format(new Date(`${detalle.fecha}T12:00:00`))}</p></div><button onClick={onClose} className="rounded-xl bg-white/10 p-2 hover:bg-white/20" aria-label="Cerrar detalle"><X size={20} /></button></header>
      <div className="max-h-[calc(88vh-120px)] overflow-y-auto p-5">
        {!cargando && !error && !soloHistorico && <div className="mb-4 grid gap-3 sm:grid-cols-3"><MiniDato titulo="Aperturas del día" valor={datos.length} /><MiniDato titulo="Chats diferentes" valor={chats} /><MiniDato titulo="Reaperturas" valor={Math.max(0, datos.length - chats)} /></div>}
        {!cargando && !error && soloHistorico && <div className="mb-4 grid gap-3 sm:grid-cols-3"><MiniDato titulo="Chats abiertos (mínimo)" valor={historico.length} /><MiniDato titulo="Con mensajes enviados" valor={historico.filter((h) => h.mensajes || h.notas).length} /><MiniDato titulo="Solo lectura" valor={historico.filter((h) => !h.mensajes && !h.notas).length} /></div>}
        {cargando ? <div className="grid min-h-48 place-items-center text-slate-500"><div className="text-center"><RefreshCw className="mx-auto mb-2 animate-spin" />Cargando detalle…</div></div> : error ? <div className="rounded-xl bg-rose-50 p-4 font-semibold text-rose-700">{error}</div> : datos.length ? <div className="space-y-3">{datos.map((d) => <article key={d.id} className="rounded-2xl border border-slate-200 p-4 transition hover:border-blue-200 hover:shadow-sm"><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-2 py-1 text-sm font-black text-blue-700"><Clock3 size={14} /> {d.hora}</span>{Number(d.visita_chat) > 1 && <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-bold text-amber-700">Reapertura #{d.visita_chat}</span>}<span className="text-xs font-semibold text-slate-400">{tiempoEntre(d.segundos_desde_anterior)}</span></div><h3 className="mt-3 truncate text-base font-black text-slate-900">{d.contacto}</h3><p className="text-sm font-semibold text-slate-600">{d.telefono}</p></div><DatosChat d={d} /></div></article>)}</div> : historico.length ? null : <div className="p-10 text-center text-slate-500">No se encontraron aperturas para este usuario y fecha.</div>}
        {!cargando && !error && historico.length > 0 && <section className={datos.length ? 'mt-6' : ''}><div className="mb-3 rounded-xl bg-indigo-50 px-3 py-2 text-xs text-indigo-800 ring-1 ring-indigo-100"><b>Antes del registro exacto{inicioRegistro ? ` (${inicioRegistro.slice(11, 16)} del ${inicioRegistro.slice(8, 10)}/${inicioRegistro.slice(5, 7)})` : ''}.</b> Chats con huella real de que los abrió este día. Si los abrió varias veces, solo se conservó la última.</div><div className="space-y-3">{historico.map((h) => <article key={h.id} className="rounded-2xl border border-indigo-100 p-4"><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 px-2 py-1 text-sm font-black text-indigo-700"><Clock3 size={14} /> {h.hora}</span><span className="text-xs font-semibold text-slate-500">{evidencia(h)}</span></div><h3 className="mt-3 truncate text-base font-black text-slate-900">{h.contacto}</h3><p className="text-sm font-semibold text-slate-600">{h.telefono}</p></div><DatosChat d={h} /></div></article>)}</div></section>}
      </div>
    </div>
  </div>;
}

function MiniDato({ titulo, valor }) { return <div className="rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200"><p className="text-xs font-bold uppercase text-slate-500">{titulo}</p><p className="mt-1 text-2xl font-black text-slate-900">{numero(valor)}</p></div>; }
