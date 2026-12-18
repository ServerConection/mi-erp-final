// ─────────────────────────────────────────────────────────────────────────────
// SELECTOR CON BUSCADOR EN EL MISMO CAMPO (2026-12-18)
// Para listas largas (ej. asesores). Se elige UNA opción.
// Busca sin importar mayúsculas ni tildes. Teclado: ↑ ↓ moverse, Enter elegir,
// Esc cerrar. La ✕ vuelve a "todos" (valor "").
//
//   <SelectorBuscable valor={x} opciones={['ANA PÉREZ', ...]} onCambiar={setX}
//                     textoTodos="TODOS" />
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, ChevronDown, X } from 'lucide-react';

const sinTildes = (s = '') => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export default function SelectorBuscable({
  valor = '',
  opciones = [],
  onCambiar,
  textoTodos = 'TODOS',
  className = 'bg-white border border-slate-300 rounded-xl px-3 py-2.5 text-[10px] font-bold text-slate-900 outline-none focus:border-blue-400 transition-colors uppercase',
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [activo, setActivo] = useState(0);
  const cajaRef = useRef(null);
  const listaRef = useRef(null);

  const filtradas = useMemo(() => {
    const q = sinTildes(texto.trim());
    return q ? opciones.filter((o) => sinTildes(o).includes(q)) : opciones;
  }, [opciones, texto]);

  useEffect(() => {
    if (!abierto) return undefined;
    const fuera = (e) => { if (!cajaRef.current?.contains(e.target)) { setAbierto(false); setTexto(''); } };
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [abierto]);

  useEffect(() => {
    listaRef.current?.children[activo]?.scrollIntoView?.({ block: 'nearest' });
  }, [activo]);

  const elegir = (v) => { onCambiar?.(v); setAbierto(false); setTexto(''); };
  const total = filtradas.length + 1; // índice 0 = "todos"

  const alTeclear = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAbierto(true); setActivo((i) => Math.min(i + 1, total - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActivo((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && abierto) { e.preventDefault(); elegir(activo === 0 ? '' : (filtradas[activo - 1] ?? '')); }
    else if (e.key === 'Escape') { setAbierto(false); setTexto(''); }
  };

  return (
    <div ref={cajaRef} className="relative w-full min-w-0">
      <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input
        type="text"
        role="combobox"
        aria-expanded={abierto}
        aria-autocomplete="list"
        className={`${className} w-full pl-8 pr-8`}
        placeholder={valor || textoTodos}
        value={abierto ? texto : (valor || '')}
        onFocus={() => { setAbierto(true); setTexto(''); setActivo(0); }}
        onChange={(e) => { setTexto(e.target.value); setAbierto(true); setActivo(e.target.value ? 1 : 0); }}
        onKeyDown={alTeclear}
      />
      {valor && !abierto ? (
        <button type="button" aria-label="Quitar selección" onClick={() => elegir('')}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-500">
          <X size={13} />
        </button>
      ) : (
        <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      )}
      {abierto && (
        <ul ref={listaRef} role="listbox"
          className="absolute z-50 mt-1 w-full min-w-[220px] max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg py-1">
          {[textoTodos, ...filtradas].map((o, i) => (
            <li key={`${i}-${o}`} role="option" aria-selected={i === 0 ? !valor : o === valor}
              onMouseDown={(e) => { e.preventDefault(); elegir(i === 0 ? '' : o); }}
              onMouseEnter={() => setActivo(i)}
              className={`px-3 py-2 text-[10px] font-bold uppercase cursor-pointer ${i === activo ? 'bg-slate-100 text-slate-900' : 'text-slate-700'}`}>
              {o}
            </li>
          ))}
          {filtradas.length === 0 && <li className="px-3 py-2 text-[10px] font-bold text-slate-400 uppercase">Sin coincidencias</li>}
        </ul>
      )}
    </div>
  );
}
