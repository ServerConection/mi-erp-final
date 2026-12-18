// ─────────────────────────────────────────────────────────────────────────────
// MAPA DE CALOR — REPORTE 180° VELSA (2026-12-18)
// ─────────────────────────────────────────────────────────────────────────────
// Ahorro de recursos:
//   · Empieza SIEMPRE cerrado (no se recuerda abierto): entrar a la pestaña no
//     dispara ninguna consulta, y la precarga del módulo tampoco lo toca.
//   · Al abrirlo pide solo la vista elegida a /reporte180/mapa-calor, que
//     devuelve totales agrupados (no el detalle de cada venta).
//   · Cada combinación vista + filtros se guarda en memoria: cerrar y volver a
//     abrir, o cambiar de vista y regresar, no repite la consulta.
//   · Usa los filtros APLICADOS (los del último "Aplicar filtros"), no los que
//     se están editando; si se aplican filtros con el mapa abierto, se recarga.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef, useState } from 'react';
import { Flame, ChevronDown } from 'lucide-react';
import { fetchConSesion } from '../utils/sesion';

const VISTAS = [
  { id: 'ciudad', texto: 'CIUDAD × DÍA' },
  { id: 'hora',   texto: 'DÍA DE SEMANA × HORA' },
];
const METRICAS = [
  { id: 'ingresos', texto: 'INGRESOS JOT' },
  { id: 'activas',  texto: 'VENTAS ACTIVAS' },
  { id: 'pct',      texto: '% ACTIVACIÓN' },
];

// Escalas de color: claro = poco, oscuro = mucho.
const ESCALA_NARANJA = ['#fff7ed', '#fed7aa', '#fdba74', '#fb923c', '#ea580c', '#c2410c', '#9a3412'];
const ESCALA_VIOLETA = ['#f5f3ff', '#ddd6fe', '#c4b5fd', '#a78bfa', '#8b5cf6', '#7c3aed', '#5b21b6'];
const ESCALA_VERDE   = ['#ecfdf5', '#bbf7d0', '#86efac', '#4ade80', '#16a34a', '#15803d', '#166534'];

// "OTRAS" junta muchas ciudades: va en gris y no entra al cálculo del máximo,
// para que no acapare el color más oscuro y deje pálidas a las ciudades reales.
const FILA_AGRUPADA = 'OTRAS';

function colorCelda(valor, maximo, escala) {
  if (valor == null) return { fondo: '#f8fafc', texto: '#cbd5e1' };      // sin registros
  if (!maximo || valor <= 0) return { fondo: escala[1], texto: '#1e293b' }; // hay registros, pero 0
  const i = Math.min(escala.length - 1, Math.max(1, Math.ceil((valor / maximo) * (escala.length - 1))));
  return { fondo: escala[i], texto: i >= 4 ? '#ffffff' : '#1e293b' };
}

// Color del botón y del punto del título: naranja para VELSA, violeta para NOVONET.
const TEMAS = {
  naranja: { punto: 'bg-orange-500', boton: 'bg-orange-600 hover:bg-orange-700', escala: ESCALA_NARANJA },
  violeta: { punto: 'bg-violet-500', boton: 'bg-violet-600 hover:bg-violet-700', escala: ESCALA_VIOLETA },
};

const pct = (activas, ingresos) => (ingresos ? (activas / ingresos) * 100 : null);

function paramsDeFiltros(filtros, vista) {
  const p = new URLSearchParams();
  Object.entries(filtros || {}).forEach(([k, v]) => {
    if (Array.isArray(v) ? v.length : v !== '' && v != null) p.set(k, Array.isArray(v) ? v.join(',') : v);
  });
  p.set('vista', vista);
  return p;
}

function Segmentado({ opciones, valor, onCambiar }) {
  return (
    <div className="flex bg-slate-100 rounded-xl p-1 gap-1">
      {opciones.map(o => (
        <button key={o.id} type="button" onClick={() => onCambiar(o.id)}
          className={`px-3 py-1.5 rounded-lg text-[9px] font-black tracking-wider transition-colors ${
            valor === o.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
          {o.texto}
        </button>
      ))}
    </div>
  );
}

export default function MapaCalor180({
  filtrosAplicados,
  endpoint = '/api/indicadores-velsa/reporte180/mapa-calor',
  empresa = 'Velsa',
  tema = 'naranja',
}) {
  const colores = TEMAS[tema] || TEMAS.naranja;
  const [abierto, setAbierto] = useState(false);
  const [vista, setVista] = useState('ciudad');
  const [metrica, setMetrica] = useState('ingresos');
  const [datos, setDatos] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState(null);
  const memoria = useRef(new Map());

  const clave = useMemo(() => paramsDeFiltros(filtrosAplicados, vista).toString(), [filtrosAplicados, vista]);

  useEffect(() => {
    if (!abierto) return undefined;
    const guardado = memoria.current.get(clave);
    if (guardado) { setDatos(guardado); setError(null); return undefined; }
    const ctrl = new AbortController();
    setCargando(true); setError(null);
    fetchConSesion(`${import.meta.env.VITE_API_URL}${endpoint}?${clave}`, { signal: ctrl.signal })
      .then(r => r.json())
      .then(d => {
        if (!d.success) throw new Error(d.error || 'No se pudo cargar el mapa');
        if (memoria.current.size > 30) memoria.current.clear();
        memoria.current.set(clave, d);
        setDatos(d);
      })
      .catch(e => { if (e.name !== 'AbortError') setError(e.message || 'No se pudo cargar el mapa'); })
      .finally(() => { if (!ctrl.signal.aborted) setCargando(false); });
    return () => ctrl.abort();
  }, [abierto, clave, endpoint]);

  // Matriz fila × columna con totales por fila y por columna.
  const tabla = useMemo(() => {
    if (!datos || datos.vista !== vista) return null;
    const celdas = new Map();
    const porFila = new Map();
    const porCol = new Map();
    const sumar = (m, k, c) => {
      const a = m.get(k) || { ingresos: 0, activas: 0 };
      a.ingresos += c.ingresos; a.activas += c.activas; m.set(k, a);
    };
    for (const c of datos.celdas) {
      celdas.set(`${c.fila}|${c.col}`, c);
      sumar(porFila, c.fila, c); sumar(porCol, c.col, c);
    }
    const valor = (c) => {
      if (!c) return null;
      return metrica === 'pct' ? pct(c.activas, c.ingresos) : c[metrica];
    };
    let maximo = 0;
    for (const c of datos.celdas) if (c.fila !== FILA_AGRUPADA) maximo = Math.max(maximo, valor(c) || 0);
    return { celdas, porFila, porCol, valor, maximo };
  }, [datos, vista, metrica]);

  const escala = metrica === 'pct' ? ESCALA_VERDE : colores.escala;
  const formato = (v) => (v == null ? '·' : metrica === 'pct' ? `${Math.round(v)}%` : v.toLocaleString());
  const detalle = (titulo, c) => (c
    ? `${titulo}\nIngresos JOT: ${c.ingresos}\nVentas activas: ${c.activas}\n% activación: ${pct(c.activas, c.ingresos)?.toFixed(1) ?? '—'}%`
    : `${titulo}\nSin registros`);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-md">
      <div className="flex flex-wrap items-center gap-3 px-6 py-4">
        <h3 className="flex-1 min-w-[220px] text-[10px] font-black text-slate-800 italic tracking-widest flex items-center gap-2 uppercase">
          <span className={`w-2 h-2 ${colores.punto} rounded-full`}></span>
          MAPA DE CALOR
          {abierto && <span className="not-italic text-slate-400">— {VISTAS.find(v => v.id === vista).texto}</span>}
        </h3>
        <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto}
          data-audit-action={`${abierto ? 'Ocultar' : 'Ver'} mapa de calor Reporte 180 ${empresa}`}
          className={`flex items-center gap-2 ${colores.boton} text-white px-4 py-2 rounded-xl text-[9px] font-black tracking-widest uppercase shadow-sm transition-colors`}>
          <Flame size={14} strokeWidth={2.4} />
          {abierto ? 'Ocultar mapa' : 'Ver mapa de calor'}
          <ChevronDown size={14} className={`transition-transform ${abierto ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {!abierto ? (
        <p className="px-6 pb-5 -mt-1 text-[9px] font-bold text-slate-400 uppercase tracking-wider">
          Ingresos y ventas activas por ciudad y día, o por día de la semana y hora. Se consulta solo al abrirlo.
        </p>
      ) : (
        <div className="px-6 pb-6">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <Segmentado opciones={VISTAS} valor={vista} onCambiar={setVista} />
            <Segmentado opciones={METRICAS} valor={metrica} onCambiar={setMetrica} />
            {datos && !cargando && (
              <span className="ml-auto text-[9px] font-black text-slate-500 uppercase tracking-wider">
                Total: {datos.total.ingresos.toLocaleString()} ingresos · {datos.total.activas.toLocaleString()} activas
              </span>
            )}
          </div>

          {cargando && (
            <div className="py-16 text-center text-[10px] font-black text-slate-400 uppercase tracking-widest animate-pulse">Cargando mapa…</div>
          )}
          {!cargando && error && (
            <div className="py-10 text-center text-[10px] font-black text-red-600 uppercase">{error}</div>
          )}
          {!cargando && !error && datos?.sinHora && vista === 'hora' && (
            <div className="py-14 text-center text-[10px] font-black text-slate-500 uppercase tracking-widest">
              La fecha de registro de estas ventas no trae la hora, así que no se puede armar esta vista.
              <div className="mt-1 text-[9px] text-slate-400">Usa la vista "Ciudad × día".</div>
            </div>
          )}
          {!cargando && !error && tabla && !(datos.sinHora && vista === 'hora') && (datos.celdas.length === 0 ? (
            <div className="py-16 text-center text-[10px] font-black text-slate-400 uppercase tracking-widest">Sin registros para estos filtros</div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="border-collapse text-[9px] font-bold w-full">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="sticky left-0 z-10 bg-slate-50 text-left px-3 py-2 text-slate-500 font-black uppercase tracking-wider min-w-[150px]">
                        {vista === 'ciudad' ? 'Ciudad' : 'Día'}
                      </th>
                      {datos.columnas.map(c => (
                        <th key={c.clave} className="px-1 py-2 text-slate-500 font-black text-center min-w-[38px]">{c.etiqueta}</th>
                      ))}
                      <th className="px-3 py-2 text-slate-700 font-black text-center bg-slate-100">TOTAL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {datos.filas.map(f => {
                      const tf = tabla.porFila.get(f.clave);
                      return (
                        <tr key={f.clave} className="border-t border-slate-100">
                          <td className="sticky left-0 z-10 bg-white px-3 py-1.5 text-slate-800 font-black uppercase whitespace-nowrap max-w-[220px] truncate" title={f.etiqueta}>
                            {f.etiqueta}
                          </td>
                          {datos.columnas.map(c => {
                            const celda = tabla.celdas.get(`${f.clave}|${c.clave}`);
                            const v = tabla.valor(celda);
                            const { fondo, texto } = f.clave === FILA_AGRUPADA
                              ? { fondo: v == null ? '#f8fafc' : '#e2e8f0', texto: v == null ? '#cbd5e1' : '#334155' }
                              : colorCelda(v, tabla.maximo, escala);
                            return (
                              <td key={c.clave} title={detalle(`${f.etiqueta} · ${c.etiqueta}`, celda)}
                                className="p-0.5 text-center">
                                <div className="rounded-md py-1.5 tabular-nums" style={{ background: fondo, color: texto }}>{formato(v)}</div>
                              </td>
                            );
                          })}
                          <td className="px-3 py-1.5 text-center font-black text-slate-900 bg-slate-50 tabular-nums" title={detalle(`${f.etiqueta} · total`, tf)}>
                            {formato(tf ? tabla.valor(tf) : null)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="border-t-2 border-slate-200 bg-slate-50">
                      <td className="sticky left-0 z-10 bg-slate-100 px-3 py-2 text-slate-900 font-black uppercase">Total</td>
                      {datos.columnas.map(c => {
                        const tc = tabla.porCol.get(c.clave);
                        return (
                          <td key={c.clave} className="px-1 py-2 text-center font-black text-slate-700 tabular-nums" title={detalle(`${c.etiqueta} · total`, tc)}>
                            {formato(tc ? tabla.valor(tc) : null)}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-center font-black text-slate-900 bg-slate-100 tabular-nums">
                        {formato(tabla.valor(datos.total))}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-3 mt-3 text-[8px] font-bold text-slate-400 uppercase tracking-wider">
                <span className="flex items-center gap-1">
                  Menos
                  {escala.slice(1).map(col => <span key={col} className="w-4 h-2.5 rounded-sm" style={{ background: col }} />)}
                  Más
                </span>
                <span>
                  {metrica === 'pct' ? '% activación = ventas activas ÷ ingresos JOT. ' : ''}
                  Fecha y hora de registro en Jotform.
                  {datos.registrosSinHora > 0 ? ` ${datos.registrosSinHora.toLocaleString()} registros sin hora no aparecen en esta vista.` : ''}
                  {vista === 'ciudad' ? ' Se muestran las 15 ciudades con más ingresos; el resto va sumado en "Otras" (en gris).' : ''}
                </span>
              </div>
            </>
          ))}
        </div>
      )}
    </div>
  );
}
