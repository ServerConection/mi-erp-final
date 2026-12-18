// ─────────────────────────────────────────────────────────────────────────────
// SECCIÓN PLEGABLE (2026-12-17) — compartida por Indicadores (Novonet) y Velsa
// ─────────────────────────────────────────────────────────────────────────────
// Plegada por defecto: mientras está cerrada NO se dibuja su contenido, para que
// la página abra más liviana. La elección se recuerda en el navegador por
// usuario, empresa y sección (`id`).
//
//   conMarco=true  → la sección es una tarjeta y el contenido va adentro.
//   conMarco=false → solo la barra de título; el contenido (que ya trae su propia
//                    tarjeta, ej. TablaKpiComercial) se dibuja debajo, sin anidar.
//   acento         → 'azul' (Novonet) | 'naranja' (Velsa). Solo cambia el punto
//                    y el texto "Desplegar/Plegar".
// ─────────────────────────────────────────────────────────────────────────────
import { useMemo, useState } from 'react';

const ACENTOS = {
  azul:    { punto: 'bg-blue-500',   accion: 'text-blue-600' },
  naranja: { punto: 'bg-orange-500', accion: 'text-orange-600' },
};

export default function SeccionPlegable({
  id,
  empresa = 'NOVONET',
  titulo,
  contador,
  extra = null,
  conMarco = true,
  acento = 'azul',
  claseCuerpo = 'px-6 pb-6',
  children,
}) {
  const a = ACENTOS[acento] || ACENTOS.azul;
  const clave = useMemo(() => {
    try {
      const u = JSON.parse(localStorage.getItem('userProfile') || '{}');
      return `erp_seccion_abierta:${String(u.usuario || u.username || 'anonimo').toLowerCase()}:${empresa}:${id}`;
    } catch { return `erp_seccion_abierta:anonimo:${empresa}:${id}`; }
  }, [empresa, id]);
  const [abierta, setAbierta] = useState(() => {
    try { return localStorage.getItem(clave) === '1'; } catch { return false; }
  });
  const alternar = () => setAbierta(prev => {
    const nuevo = !prev;
    try { localStorage.setItem(clave, nuevo ? '1' : '0'); } catch { /* sin almacenamiento */ }
    return nuevo;
  });

  const barra = (
    <div className="flex items-center gap-3 px-5 py-3.5">
      <button
        type="button"
        onClick={alternar}
        aria-expanded={abierta}
        data-audit-action={`${abierta ? 'Plegar' : 'Desplegar'} ${titulo}`}
        className="flex-1 flex items-center justify-between gap-3 text-left"
      >
        <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest flex items-center gap-2 italic">
          <span className={`w-2 h-2 ${a.punto} rounded-full`}></span>
          {titulo}
          {contador != null && (
            <span className="ml-1 bg-slate-100 text-slate-500 px-2 py-0.5 rounded-full text-[8px] font-black not-italic">{contador}</span>
          )}
        </span>
        <span className={`text-[10px] font-black ${a.accion} uppercase tracking-wider flex items-center gap-1.5`}>
          {abierta ? 'Plegar' : 'Desplegar'}
          <span className={`inline-block transition-transform duration-200 ${abierta ? 'rotate-180' : ''}`}>▾</span>
        </span>
      </button>
      {extra}
    </div>
  );

  if (conMarco) {
    return (
      <div className="bg-white border border-slate-200 shadow-sm rounded-2xl mb-6">
        {barra}
        {abierta && <div className={claseCuerpo}>{children}</div>}
      </div>
    );
  }
  return (
    <div className="mb-8">
      <div className={`bg-white border border-slate-200 shadow-sm rounded-2xl ${abierta ? 'mb-3' : ''}`}>{barra}</div>
      {abierta && children}
    </div>
  );
}
