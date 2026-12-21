/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Archivos Compartidos · Una celda de la grilla
 * ═══════════════════════════════════════════════════════════════════════════════
 * Responsabilidad única: mostrar y editar UN valor según el tipo de su columna.
 * No sabe de sockets, ni de permisos globales, ni de guardar en el servidor:
 * recibe `valor`, avisa con `onCambio` y `onSalir`, y nada más.
 *
 * Estados: reposo (texto plano) → edición (input real, al hacer clic o escribir).
 * Mantener el input montado solo durante la edición es lo que hace que una
 * hoja de 500×8 se sienta ligera: se renderizan 4000 <div>, no 4000 <input>.
 */

import { memo, useEffect, useRef, useState } from 'react';
import { Calendar, ChevronDown, ListChecks, Lock, Phone, User } from 'lucide-react';

// Botón de llamada de las columnas TELEFONO. `llamada` llega desde HojaEditor:
//   { fase: 'enviando' | 'cola' | 'llamada' | 'tipificar', segundos }
// `bloqueo` (texto) = no se puede llamar ahora y por qué.
const ICONO_TEL = <Phone className="w-3.5 h-3.5" aria-hidden="true" />;
const reloj = (s = 0) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function BotonLlamada({ llamada, bloqueo, onLlamar, onTipificar }) {
  const parar = (e) => e.stopPropagation();
  const chip = 'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-semibold';
  if (llamada?.fase === 'enviando') {
    return <span className={`${chip} bg-slate-100 text-slate-500`}><span className="h-2 w-2 rounded-full bg-slate-400" />Enviando…</span>;
  }
  if (llamada?.fase === 'cola') {
    return (
      <span className={`${chip} bg-blue-50 text-blue-700`} title="Contesta en el Automarcador de Bitrix">
        <span className="h-2 w-2 rounded-full bg-blue-600" />En cola
      </span>
    );
  }
  if (llamada?.fase === 'llamada') {
    return (
      <span className={`${chip} bg-emerald-50 text-emerald-700`} title="En llamada por Bitrix">
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500 motion-reduce:animate-none" />{reloj(llamada.segundos)}
      </span>
    );
  }
  if (llamada?.fase === 'tipificar') {
    return (
      <button
        type="button"
        onClick={(e) => { parar(e); onTipificar(); }}
        className={`${chip} border border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100`}
        title="La llamada terminó: registra el resultado en esta fila"
      >
        <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />Resultado
      </button>
    );
  }
  if (bloqueo) {
    return (
      <button type="button" disabled title={bloqueo} aria-label={`Llamar (no disponible: ${bloqueo})`}
        className={`${chip} cursor-not-allowed bg-slate-100 text-slate-400`}>
        {ICONO_TEL}Llamar
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => { parar(e); onLlamar(); }}
      onDoubleClick={parar}
      className={`${chip} bg-emerald-600 text-white hover:bg-emerald-700`}
      title="Llamar por el Automarcador de Bitrix"
    >
      {ICONO_TEL}Llamar
    </button>
  );
}

function CeldaBase({
  valor,
  columna,
  usuarios,
  editable,
  seleccionada,
  editando,
  focoAjeno,       // { nombre, color } si otra persona está parada aquí
  rastro,          // { por, at } — quién escribió este valor y cuándo
  llamada,         // solo TELEFONO: estado de la llamada de esta fila
  bloqueoLlamada,  // solo TELEFONO: por qué no se puede llamar ahora (o null)
  fondo,           // color de fondo de la fila (llamada en curso / por tipificar)
  onLlamar,
  onTipificar,
  onSeleccionar,
  onEmpezarEdicion,
  onCambio,
  onSalir,
}) {
  const [borrador, setBorrador] = useState(columna.tipo === 'TELEFONO' ? '' : (valor ?? ''));
  const ref = useRef(null);

  // Si el valor llega desde otro usuario por socket y no estamos editando,
  // se adopta. Si estamos editando, se respeta lo que la persona está tecleando.
  const esTelefono = columna.tipo === 'TELEFONO';

  useEffect(() => {
    // Teléfono: lo que se ve es la máscara, no el número. Editar = escribir
    // el número nuevo desde cero, nunca partir de "099 ••• ••48".
    if (!editando) setBorrador(esTelefono ? '' : (valor ?? ''));
  }, [valor, editando, esTelefono]);

  useEffect(() => {
    if (editando && ref.current) {
      ref.current.focus();
      if (ref.current.select) ref.current.select();
    }
  }, [editando]);

  const confirmar = (nuevo) => {
    // En un teléfono, dejar el campo vacío es "no cambiar", no "borrar".
    if (esTelefono) { if (String(nuevo ?? '').trim()) onCambio(String(nuevo).trim()); return; }
    if (String(nuevo ?? '') !== String(valor ?? '')) onCambio(nuevo === '' ? null : nuevo);
  };

  const alTeclado = (e) => {
    if (e.key === 'Enter' && columna.tipo !== 'LISTA') {
      e.preventDefault();
      confirmar(borrador);
      onSalir('abajo');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setBorrador(esTelefono ? '' : (valor ?? ''));
      onSalir('quedarse');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      confirmar(borrador);
      onSalir(e.shiftKey ? 'izquierda' : 'derecha');
    }
  };

  // ── Texto visible en reposo ────────────────────────────────────────────────
  let mostrado = valor ?? '';
  if (columna.tipo === 'USUARIO' && valor) {
    mostrado = usuarios.get(String(valor)) || `Usuario ${valor}`;
  } else if (columna.tipo === 'FECHA' && valor) {
    const [a, m, d] = String(valor).split('-');
    mostrado = `${d}/${m}/${a}`;
  }

  // ── Marco: selección propia o foco de otra persona ─────────────────────────
  const estilo = {};
  let clasesMarco = 'border-slate-200';
  if (seleccionada) {
    clasesMarco = 'ring-2 ring-blue-500 ring-inset border-blue-500 z-10';
  } else if (focoAjeno) {
    clasesMarco = 'border-transparent';
    estilo.boxShadow = `inset 0 0 0 2px ${focoAjeno.color}`;
  }

  const base = `relative h-9 border-b border-r px-2 text-sm text-slate-700 ${clasesMarco}`;

  // ── Modo edición ───────────────────────────────────────────────────────────
  if (editando && editable && !columna.soloLectura) {
    if (columna.tipo === 'LISTA') {
      return (
        <div className={base} style={estilo}>
          <select
            ref={ref}
            value={borrador ?? ''}
            onChange={(e) => { setBorrador(e.target.value); confirmar(e.target.value); }}
            onBlur={() => onSalir('quedarse')}
            onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Tab') alTeclado(e); }}
            className="absolute inset-0 w-full bg-white px-2 text-sm outline-none"
          >
            <option value="">—</option>
            {(columna.opciones || []).map(o => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
      );
    }

    if (columna.tipo === 'USUARIO') {
      return (
        <div className={base} style={estilo}>
          <select
            ref={ref}
            value={borrador ?? ''}
            onChange={(e) => { setBorrador(e.target.value); confirmar(e.target.value); }}
            onBlur={() => onSalir('quedarse')}
            onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Tab') alTeclado(e); }}
            className="absolute inset-0 w-full bg-white px-2 text-sm outline-none"
          >
            <option value="">—</option>
            {[...usuarios.entries()].map(([id, nombre]) => (
              <option key={id} value={id}>{nombre}</option>
            ))}
          </select>
        </div>
      );
    }

    return (
      <div className={base} style={estilo}>
        <input
          ref={ref}
          type={columna.tipo === 'FECHA' ? 'date' : esTelefono ? 'tel' : 'text'}
          value={borrador ?? ''}
          placeholder={esTelefono ? (valor ? `Reemplazar ${valor}` : 'Ej. 0991234567') : undefined}
          aria-label={esTelefono ? `Nuevo número para ${columna.nombre}` : undefined}
          autoComplete={esTelefono ? 'off' : undefined}
          onChange={(e) => setBorrador(e.target.value)}
          onBlur={() => { confirmar(borrador); onSalir('quedarse'); }}
          onKeyDown={alTeclado}
          className="absolute inset-0 w-full bg-white px-2 text-sm outline-none"
        />
      </div>
    );
  }

  // ── Modo reposo ────────────────────────────────────────────────────────────
  const bloqueada = !editable || columna.soloLectura;

  // Trazabilidad discreta: el dato de quién escribió cada valor ya se guardaba,
  // pero no se veía por ningún lado. Va en el tooltip para no ensuciar la
  // grilla — aparece solo al pasar el mouse por encima.
  const pista = (() => {
    if (!rastro?.at) return mostrado || undefined;
    const quien = rastro.por ? (usuarios.get(String(rastro.por)) || usuarios.get(rastro.por)) : null;
    const cuando = new Date(rastro.at).toLocaleString('es-EC', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
    return `${mostrado || '(vacío)'}\n— ${quien ? `${quien}, ` : ''}${cuando}`;
  })();

  return (
    <div
      className={`${base} flex items-center gap-1 cursor-${bloqueada ? 'default' : 'cell'} ${fondo || (bloqueada ? 'bg-slate-50/60' : 'bg-white hover:bg-slate-50')} overflow-hidden`}
      style={estilo}
      onClick={onSeleccionar}
      onDoubleClick={() => !bloqueada && onEmpezarEdicion()}
      title={esTelefono ? (valor ? 'Número protegido' : undefined) : pista}
    >
      {esTelefono && valor && <Lock className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />}
      <span className={`truncate ${esTelefono ? 'select-none font-mono text-[13px] text-slate-600' : ''}`}>{mostrado}</span>
      {esTelefono && valor && (
        <span className="ml-auto flex shrink-0 items-center">
          <BotonLlamada llamada={llamada} bloqueo={bloqueoLlamada} onLlamar={onLlamar} onTipificar={onTipificar} />
        </span>
      )}

      {!bloqueada && seleccionada && columna.tipo === 'LISTA'   && <ChevronDown className="ml-auto w-3.5 h-3.5 shrink-0 text-slate-400" />}
      {!bloqueada && seleccionada && columna.tipo === 'FECHA'   && <Calendar    className="ml-auto w-3.5 h-3.5 shrink-0 text-slate-400" />}
      {!bloqueada && seleccionada && columna.tipo === 'USUARIO' && <User        className="ml-auto w-3.5 h-3.5 shrink-0 text-slate-400" />}

      {focoAjeno && (
        <span
          className="pointer-events-none absolute -top-4 left-0 whitespace-nowrap rounded px-1 py-0.5 text-[10px] font-medium text-white"
          style={{ backgroundColor: focoAjeno.color }}
        >
          {focoAjeno.nombre}
        </span>
      )}
    </div>
  );
}

/**
 * memo con comparación explícita: sin esto, escribir en UNA celda vuelve a
 * renderizar las 4000 de la hoja y se siente lento.
 */
export default memo(CeldaBase, (a, b) =>
  a.valor === b.valor &&
  a.editando === b.editando &&
  a.seleccionada === b.seleccionada &&
  a.editable === b.editable &&
  a.columna === b.columna &&
  a.usuarios === b.usuarios &&
  a.focoAjeno?.usuarioId === b.focoAjeno?.usuarioId &&
  a.rastro?.at === b.rastro?.at &&
  a.fondo === b.fondo &&
  a.bloqueoLlamada === b.bloqueoLlamada &&
  a.llamada?.fase === b.llamada?.fase &&
  a.llamada?.segundos === b.llamada?.segundos
);
