/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Archivos Compartidos · Editor de una hoja
 * ═══════════════════════════════════════════════════════════════════════════════
 * La grilla colaborativa. Junta tres flujos que conviene no mezclar mentalmente:
 *
 *   1. LOCAL    → el usuario escribe. Se pinta al instante (optimista) y se
 *                 guarda en el servidor con medio segundo de retardo.
 *   2. REMOTO   → llegan cambios de otros por socket y se aplican al estado.
 *   3. PRESENCIA→ quién está mirando y en qué celda. Puro adorno, no toca datos.
 *
 * Si el guardado falla, se revierte la celda y se avisa: nunca queda un valor
 * en pantalla que el servidor no tenga.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Clock, Columns3, Download, Lock, Plus, Search,
  Share2, Trash2, Upload, Users,
} from 'lucide-react';
import {
  hojasApi, useSocketHoja, puedeEditar, esDueno, descargar, perfilPuedeDescargar, mascaraTelefono,
} from '../../hooks/useHojas';
import { Avatar, Cargando, ErrorBox, Modal, NivelBadge, Vacio, Aviso } from './ui';
import Celda from './Celda';
import ColumnasModal from './ColumnasModal';
import PermisosModal from './PermisosModal';
import HistorialPanel from './HistorialPanel';

const RETARDO_GUARDADO = 500;

// Botón de llamada (columnas TELEFONO)
const SONDEO_AUTOMARCADOR_MS = 10000;  // ¿el Automarcador de Bitrix está en "Iniciar"?
const SONDEO_LLAMADA_MS      = 3000;   // estado de la llamada en curso
const FASES_OCUPADO = ['enviando', 'cola', 'llamada'];
const FASE_DE_ESTADO = { pendiente: 'cola', en_llamada: 'llamada', contestada: 'tipificar', no_contesta: 'tipificar', fallida: 'tipificar' };
const PILDORA_AUTOMARCADOR = {
  iniciado:     { texto: 'Automarcador conectado · en Iniciar', clase: 'bg-emerald-50 border-emerald-200 text-emerald-800', punto: 'bg-emerald-500' },
  detenido:     { texto: 'Automarcador detenido',               clase: 'bg-amber-50 border-amber-200 text-amber-800',       punto: 'bg-amber-500' },
  desconectado: { texto: 'Automarcador sin conectar',           clase: 'bg-rose-50 border-rose-200 text-rose-800',          punto: 'bg-rose-500' },
};

export default function HojaEditor({ hojaId, onVolver }) {
  const [datos, setDatos]       = useState(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError]       = useState(null);
  const [aviso, setAviso]       = useState(null);

  const [seleccion, setSeleccion] = useState(null);   // { filaId, columnaId }
  const [editando, setEditando]   = useState(null);   // { filaId, columnaId }
  const [busqueda, setBusqueda]   = useState('');
  const [conectados, setConectados] = useState([]);
  const [focosAjenos, setFocosAjenos] = useState({}); // "filaId:columnaId" → { … }

  const [modal, setModal] = useState(null);           // columnas | permisos | historial | importar
  const inputArchivo = useRef(null);

  // Timers de guardado diferido, uno por celda.
  const timers = useRef(new Map());

  // Botón de llamada: estado del Automarcador del usuario y la llamada en curso
  // ({ filaId, columnaId, itemId, fase, inicio, segundos }). Solo una a la vez.
  const [automarcador, setAutomarcador] = useState(null);  // { estado, mensaje }
  const [llamada, setLlamada] = useState(null);
  const llamadaRef = useRef(null);
  useEffect(() => { llamadaRef.current = llamada; }, [llamada]);

  const notificar = (mensaje, tipo = 'info') => setAviso({ mensaje, tipo });

  // ── Carga inicial ───────────────────────────────────────────────────────────
  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const r = await hojasApi.detalle(hojaId);
      setDatos(r.data);
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  }, [hojaId]);

  useEffect(() => { cargar(); }, [cargar]);

  // ── Eventos en vivo ─────────────────────────────────────────────────────────
  const yo = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('userProfile') || '{}')?.id ?? null; }
    catch { return null; }
  }, []);

  // Solo administradores y gerencia descargan el archivo. El servidor lo
  // rechaza igual (ver hojas.routes.js); acá solo se evita mostrar un botón
  // que va a fallar.
  const puedeDescargar = useMemo(() => perfilPuedeDescargar(), []);

  const { avisarFoco } = useSocketHoja(hojaId, {
    // Un cambio que YO hice ya está pintado: ignoro el eco de mi propio evento.
    'hoja:celda': ({ filaId, columnaId, valor, por, ts }) => {
      if (por === yo) return;
      setDatos(d => d && ({
        ...d,
        filas: d.filas.map(f =>
          f.id === filaId
            ? {
                ...f,
                valores: { ...f.valores, [columnaId]: valor },
                // El rastro se actualiza junto con el valor: si no, el tooltip
                // seguiría atribuyendo el dato a quien lo escribió antes.
                rastro: { ...f.rastro, [columnaId]: { por, at: ts || new Date().toISOString() } },
              }
            : f
        ),
      }));
    },

    'hoja:fila-creada': ({ fila, por }) => {
      if (por === yo) return;
      setDatos(d => (d && !d.filas.some(f => f.id === fila.id))
        ? { ...d, filas: [...d.filas, fila] }
        : d);
    },

    'hoja:fila-eliminada': ({ filaId, por }) => {
      if (por === yo) return;
      setDatos(d => d && ({ ...d, filas: d.filas.filter(f => f.id !== filaId) }));
    },

    'hoja:columna-creada':  ({ columna, por }) => {
      if (por === yo) return;
      setDatos(d => d && ({ ...d, columnas: [...d.columnas, columna] }));
    },
    'hoja:columna-editada': ({ columna, por }) => {
      if (por === yo) return;
      setDatos(d => d && ({ ...d, columnas: d.columnas.map(c => c.id === columna.id ? columna : c) }));
    },
    'hoja:columna-eliminada': ({ columnaId, por }) => {
      if (por === yo) return;
      setDatos(d => d && ({ ...d, columnas: d.columnas.filter(c => c.id !== columnaId) }));
    },

    'hoja:presencia': ({ usuarios }) => setConectados(usuarios || []),

    'hoja:foco': ({ filaId, columnaId, usuarioId, nombre, color }) => {
      setFocosAjenos(prev => {
        // Cada persona ocupa una sola celda: se limpia su posición anterior.
        const limpio = Object.fromEntries(
          Object.entries(prev).filter(([, v]) => v.usuarioId !== usuarioId)
        );
        if (filaId && columnaId) limpio[`${filaId}:${columnaId}`] = { usuarioId, nombre, color };
        return limpio;
      });
    },

    'hoja:recargar': () => { cargar(); notificar('La hoja se actualizó'); },

    'hoja:permisos': ({ revocadoA }) => {
      if (revocadoA === yo) {
        notificar('Ya no tienes acceso a este archivo', 'error');
        setTimeout(onVolver, 1500);
      }
    },

    'hoja:denegado': () => {
      notificar('No tienes acceso a este archivo', 'error');
      setTimeout(onVolver, 1500);
    },
  });

  // Avisar a los demás dónde estoy parado.
  useEffect(() => {
    avisarFoco(seleccion?.filaId ?? null, seleccion?.columnaId ?? null);
  }, [seleccion, avisarFoco]);

  // ── Guardado de celdas ──────────────────────────────────────────────────────
  const guardarCelda = useCallback((filaId, columnaId, valor, tipo) => {
    const clave = `${filaId}:${columnaId}`;
    const esTel = tipo === 'TELEFONO';
    // El teléfono nunca se pinta completo, ni siquiera a quien lo escribió.
    const pintado = esTel ? mascaraTelefono(valor) : valor;

    // Registrar algo en la fila que acaba de llamar = ya la tipificó.
    if (!esTel && llamadaRef.current?.filaId === filaId && llamadaRef.current?.fase === 'tipificar') {
      setLlamada(null);
    }

    // Guardo el valor previo ANTES de pintar, por si hay que revertir.
    let previo;
    setDatos(d => {
      if (!d) return d;
      previo = d.filas.find(f => f.id === filaId)?.valores?.[columnaId] ?? null;
      return {
        ...d,
        filas: d.filas.map(f =>
          f.id === filaId
            ? {
                ...f,
                valores: { ...f.valores, [columnaId]: pintado },
                rastro: { ...f.rastro, [columnaId]: { por: yo, at: new Date().toISOString() } },
              }
            : f
        ),
      };
    });

    clearTimeout(timers.current.get(clave));
    timers.current.set(clave, setTimeout(async () => {
      timers.current.delete(clave);
      try {
        const r = await hojasApi.guardarCelda(hojaId, filaId, columnaId, valor);
        // Teléfono: lo que vale es la máscara que devuelve el servidor.
        if (esTel) {
          setDatos(d => d && ({
            ...d,
            filas: d.filas.map(f =>
              f.id === filaId ? { ...f, valores: { ...f.valores, [columnaId]: r?.data?.valor ?? pintado } } : f
            ),
          }));
        }
      } catch (e) {
        setDatos(d => d && ({
          ...d,
          filas: d.filas.map(f =>
            f.id === filaId ? { ...f, valores: { ...f.valores, [columnaId]: previo } } : f
          ),
        }));
        notificar(e.message, 'error');
      }
    }, RETARDO_GUARDADO));
  }, [hojaId]);

  // Al salir de la página no se pierde lo último escrito.
  useEffect(() => {
    const pendientes = timers.current;
    return () => { for (const t of pendientes.values()) clearTimeout(t); };
  }, []);

  // ── Botón de llamada ────────────────────────────────────────────────────────
  const tieneTelefono = !!datos?.columnas?.some(c => c.tipo === 'TELEFONO');

  // ¿El Automarcador de Bitrix de este usuario está en "Iniciar"? Solo se
  // pregunta si la hoja tiene teléfonos, y no mientras la pestaña está oculta.
  useEffect(() => {
    if (!tieneTelefono) return undefined;
    let vivo = true;
    const consultar = async () => {
      if (document.hidden) return;
      try {
        const r = await hojasApi.estadoAutomarcador();
        if (vivo) setAutomarcador(r.data);
      } catch { if (vivo) setAutomarcador(a => a || { estado: 'desconectado', mensaje: null }); }
    };
    consultar();
    const t = setInterval(consultar, SONDEO_AUTOMARCADOR_MS);
    document.addEventListener('visibilitychange', consultar);
    return () => { vivo = false; clearInterval(t); document.removeEventListener('visibilitychange', consultar); };
  }, [tieneTelefono]);

  // Seguimiento de la llamada en curso: en cola → en llamada → terminó.
  const faseLlamada = llamada?.fase;
  const itemLlamada = llamada?.itemId;
  useEffect(() => {
    if (!itemLlamada || !['cola', 'llamada'].includes(faseLlamada)) return undefined;
    let vivo = true;
    const consultar = async () => {
      try {
        const r = await hojasApi.estadoLlamada(hojaId, itemLlamada);
        if (!vivo) return;
        const { estado, desde } = r.data;
        if (estado === 'omitida') {
          setLlamada(null);
          notificar('La llamada no se realizó. Revisa el Automarcador en Bitrix e inténtalo de nuevo.', 'error');
          return;
        }
        const fase = FASE_DE_ESTADO[estado] || 'cola';
        setLlamada(l => (l && l.itemId === itemLlamada && l.fase !== fase)
          ? { ...l, fase, inicio: fase === 'llamada' ? (desde ? new Date(desde).getTime() : Date.now()) : l.inicio, segundos: 0 }
          : l);
      } catch { /* un sondeo fallido no corta la llamada: se reintenta */ }
    };
    consultar();
    const t = setInterval(consultar, SONDEO_LLAMADA_MS);
    return () => { vivo = false; clearInterval(t); };
  }, [hojaId, itemLlamada, faseLlamada]);

  // Reloj de la llamada en curso.
  useEffect(() => {
    if (faseLlamada !== 'llamada') return undefined;
    const t = setInterval(() => {
      setLlamada(l => l && l.fase === 'llamada'
        ? { ...l, segundos: Math.max(0, Math.floor((Date.now() - (l.inicio || Date.now())) / 1000)) }
        : l);
    }, 1000);
    return () => clearInterval(t);
  }, [faseLlamada]);

  // Estable a propósito (sin dependencias de estado): Celda está memorizada y
  // conserva la función que recibió la primera vez.
  const llamar = useCallback(async (filaId, columnaId) => {
    if (FASES_OCUPADO.includes(llamadaRef.current?.fase)) return;
    setLlamada({ filaId, columnaId, itemId: null, fase: 'enviando', inicio: null, segundos: 0 });
    try {
      const r = await hojasApi.llamar(hojaId, filaId, columnaId);
      setLlamada({ filaId, columnaId, itemId: r.data.itemId, fase: 'cola', inicio: null, segundos: 0 });
    } catch (e) {
      setLlamada(null);
      notificar(e.message, 'error');
      // Si el servidor dice que el Automarcador no está en Iniciar, se refleja ya.
      hojasApi.estadoAutomarcador().then(r => setAutomarcador(r.data)).catch(() => {});
    }
  }, [hojaId]);

  const datosRef = useRef(null);
  useEffect(() => { datosRef.current = datos; }, [datos]);

  // "Resultado": lleva a la primera columna de lista de la fila (normalmente
  // "Resultado") y abre el desplegable para tipificar sin buscar la fila.
  const tipificar = useCallback((filaId) => {
    const col = datosRef.current?.columnas?.find(c => c.tipo === 'LISTA');
    if (!col) { setLlamada(null); return; }
    setSeleccion({ filaId, columnaId: col.id });
    setEditando({ filaId, columnaId: col.id });
  }, []);
  const bloqueoGeneral = !automarcador
    ? 'Consultando el Automarcador…'
    : automarcador.estado !== 'iniciado'
      ? (automarcador.mensaje || 'Abre el Automarcador en Bitrix y presiona "Iniciar".')
      : null;

  // ── Filas y columnas ────────────────────────────────────────────────────────
  const agregarFila = async () => {
    try {
      const r = await hojasApi.crearFila(hojaId);
      setDatos(d => d && ({ ...d, filas: [...d.filas, r.data] }));
      setSeleccion({ filaId: r.data.id, columnaId: datos.columnas[0]?.id });
    } catch (e) { notificar(e.message, 'error'); }
  };

  const eliminarFila = async (filaId) => {
    if (!window.confirm('¿Eliminar esta fila?')) return;
    try {
      await hojasApi.eliminarFila(hojaId, filaId);
      setDatos(d => d && ({ ...d, filas: d.filas.filter(f => f.id !== filaId) }));
    } catch (e) { notificar(e.message, 'error'); }
  };

  // ── Excel ───────────────────────────────────────────────────────────────────
  const exportar = async () => {
    try {
      const blob = await hojasApi.exportar(hojaId);
      descargar(blob, `${datos.hoja.nombre}.xlsx`);
    } catch (e) { notificar(e.message, 'error'); }
  };

  const importar = async (archivo) => {
    if (!archivo) return;
    try {
      const r = await hojasApi.importar(hojaId, archivo);
      await cargar();
      notificar(r.mensaje, 'ok');
      if (r.data?.omitidos?.length) {
        notificar(`${r.data.omitidos.length} valores se omitieron por formato`, 'info');
      }
    } catch (e) { notificar(e.message, 'error'); }
    finally { if (inputArchivo.current) inputArchivo.current.value = ''; }
  };

  // ── Navegación con teclado ──────────────────────────────────────────────────
  const mover = useCallback((direccion) => {
    if (!datos || !seleccion) return;
    const filas = datos.filas;
    const cols  = datos.columnas;
    const iF = filas.findIndex(f => f.id === seleccion.filaId);
    const iC = cols.findIndex(c => c.id === seleccion.columnaId);
    if (iF < 0 || iC < 0) return;

    const destino = {
      arriba:    [iF - 1, iC],
      abajo:     [iF + 1, iC],
      izquierda: [iF, iC - 1],
      derecha:   [iF, iC + 1],
    }[direccion];
    if (!destino) return;

    const [nF, nC] = destino;
    if (nF < 0 || nF >= filas.length || nC < 0 || nC >= cols.length) return;
    setSeleccion({ filaId: filas[nF].id, columnaId: cols[nC].id });
  }, [datos, seleccion]);

  useEffect(() => {
    const alPulsar = (e) => {
      if (editando || modal) return;
      if (!seleccion) return;
      // No robar el teclado si la persona está en el buscador.
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;

      const mapa = {
        ArrowUp: 'arriba', ArrowDown: 'abajo',
        ArrowLeft: 'izquierda', ArrowRight: 'derecha',
      };
      if (mapa[e.key]) { e.preventDefault(); mover(mapa[e.key]); return; }
      if (e.key === 'Tab')   { e.preventDefault(); mover(e.shiftKey ? 'izquierda' : 'derecha'); return; }
      if (e.key === 'Enter') { e.preventDefault(); setEditando(seleccion); return; }

      // Empezar a escribir directamente entra en edición, como en Excel.
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) setEditando(seleccion);
    };

    window.addEventListener('keydown', alPulsar);
    return () => window.removeEventListener('keydown', alPulsar);
  }, [seleccion, editando, modal, mover]);

  const alSalirDeCelda = useCallback((direccion) => {
    setEditando(null);
    if (direccion && direccion !== 'quedarse') mover(direccion);
  }, [mover]);

  // ── Derivados ───────────────────────────────────────────────────────────────
  const mapaUsuarios = useMemo(
    () => new Map((datos?.usuarios || []).map(u => [String(u.id), u.nombre])),
    [datos?.usuarios]
  );

  const filasVisibles = useMemo(() => {
    if (!datos) return [];
    const q = busqueda.trim().toLowerCase();
    if (!q) return datos.filas;
    return datos.filas.filter(f =>
      Object.entries(f.valores).some(([colId, v]) => {
        if (!v) return false;
        const col = datos.columnas.find(c => c.id === Number(colId));
        const texto = col?.tipo === 'USUARIO' ? (mapaUsuarios.get(String(v)) || '') : String(v);
        return texto.toLowerCase().includes(q);
      })
    );
  }, [datos, busqueda, mapaUsuarios]);

  // ── Render ──────────────────────────────────────────────────────────────────
  if (cargando) return <Cargando texto="Abriendo el archivo…" />;
  if (error)    return <div className="p-6"><ErrorBox error={error} onReintentar={cargar} /></div>;
  if (!datos)   return null;

  const { hoja, nivel, columnas } = datos;
  const escribible = puedeEditar(nivel);
  const dueno      = esDueno(nivel);
  const anchoTotal = columnas.reduce((s, c) => s + c.ancho, 0) + 96;

  return (
    <div className="flex h-full flex-col">
      {/* ── Cabecera ───────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <button onClick={onVolver} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" title="Volver">
          <ArrowLeft className="w-5 h-5" />
        </button>

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: hoja.color }} />
            <h2 className="truncate font-semibold text-slate-800">{hoja.nombre}</h2>
            <NivelBadge nivel={nivel} />
          </div>
          {hoja.descripcion && <p className="truncate text-xs text-slate-500">{hoja.descripcion}</p>}
        </div>

        {/* Quién está viendo la hoja ahora mismo */}
        {conectados.length > 0 && (
          <div className="ml-2 flex items-center -space-x-2">
            {conectados.slice(0, 5).map(u => (
              <Avatar key={u.usuarioId} nombre={u.nombre} color={u.color} size={26} titulo={`${u.nombre} · viendo ahora`} />
            ))}
            {conectados.length > 5 && (
              <span className="ml-3 text-xs text-slate-500">+{conectados.length - 5}</span>
            )}
          </div>
        )}

        {tieneTelefono && automarcador && (
          <span
            className={`ml-2 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${PILDORA_AUTOMARCADOR[automarcador.estado]?.clase || ''}`}
            role="status"
          >
            <span className={`h-2 w-2 rounded-full ${PILDORA_AUTOMARCADOR[automarcador.estado]?.punto || ''}`} />
            {PILDORA_AUTOMARCADOR[automarcador.estado]?.texto}
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar…"
              className="w-44 rounded-md border border-slate-200 py-1.5 pl-8 pr-3 text-sm outline-none focus:border-blue-400"
            />
          </div>

          <Boton onClick={() => setModal('historial')} icono={Clock} texto="Historial" />
          {puedeDescargar && <Boton onClick={exportar} icono={Download} texto="Excel" />}

          {escribible && (
            <>
              <input
                ref={inputArchivo} type="file" accept=".xlsx,.xls,.csv" className="hidden"
                onChange={(e) => importar(e.target.files?.[0])}
              />
              <Boton onClick={() => inputArchivo.current?.click()} icono={Upload} texto="Importar" />
            </>
          )}

          {dueno && (
            <>
              <Boton onClick={() => setModal('columnas')} icono={Columns3} texto="Columnas" />
              <Boton onClick={() => setModal('permisos')} icono={Share2} texto="Compartir" destacado />
            </>
          )}
        </div>
      </div>

      {tieneTelefono && automarcador && automarcador.estado !== 'iniciado' && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          <span className="font-semibold">Para llamar:</span>
          <span>{automarcador.mensaje || 'abre el Automarcador en Bitrix y presiona "Iniciar".'} Los botones se activan solos.</span>
        </div>
      )}

      {/* ── Grilla ─────────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-auto bg-slate-50 p-4">
        {columnas.length === 0 ? (
          <Vacio
            titulo="Esta hoja todavía no tiene columnas"
            texto={dueno ? 'Define las columnas para empezar a registrar información.' : 'Pide al creador que defina las columnas.'}
            accion={dueno && (
              <button onClick={() => setModal('columnas')} className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700">
                Definir columnas
              </button>
            )}
          />
        ) : (
          <div className="inline-block min-w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            <div style={{ minWidth: anchoTotal }}>
              {/* Encabezado */}
              <div className="sticky top-0 z-20 flex bg-slate-100">
                <div className="flex h-9 w-12 shrink-0 items-center justify-center border-b border-r border-slate-200 text-[11px] font-semibold text-slate-400">
                  #
                </div>
                {columnas.map(c => (
                  <div
                    key={c.id}
                    style={{ width: c.ancho }}
                    className="flex h-9 shrink-0 items-center gap-1 border-b border-r border-slate-200 px-2 text-xs font-semibold text-slate-600"
                  >
                    <span className="truncate">{c.nombre}</span>
                    {c.soloLectura && <span className="text-[10px] text-slate-400">(bloqueada)</span>}
                  </div>
                ))}
                <div className="w-12 shrink-0 border-b border-slate-200" />
              </div>

              {/* Filas */}
              {filasVisibles.map((fila, i) => (
                <div key={fila.id} className="group flex">
                  <div className="flex h-9 w-12 shrink-0 items-center justify-center border-b border-r border-slate-200 bg-slate-50 text-[11px] text-slate-400">
                    {i + 1}
                  </div>

                  {columnas.map(col => {
                    const activa   = seleccion?.filaId === fila.id && seleccion?.columnaId === col.id;
                    const enEdicion = editando?.filaId === fila.id && editando?.columnaId === col.id;
                    const filaLlamando = llamada?.filaId === fila.id;
                    const esTel = col.tipo === 'TELEFONO';
                    const fondo = !filaLlamando ? undefined
                      : llamada.fase === 'tipificar' ? 'bg-amber-50' : 'bg-emerald-50/70';
                    const llamadaCelda = esTel && filaLlamando && llamada.columnaId === col.id ? llamada : null;
                    const bloqueoLlamada = !esTel || llamadaCelda ? null
                      : bloqueoGeneral || (FASES_OCUPADO.includes(llamada?.fase) ? 'Termina la llamada en curso' : null);
                    return (
                      <div key={col.id} style={{ width: col.ancho }} className="shrink-0">
                        <Celda
                          valor={fila.valores[col.id] ?? ''}
                          columna={col}
                          usuarios={mapaUsuarios}
                          editable={escribible}
                          seleccionada={activa}
                          editando={enEdicion}
                          focoAjeno={focosAjenos[`${fila.id}:${col.id}`]}
                          rastro={fila.rastro?.[col.id]}
                          fondo={fondo}
                          llamada={llamadaCelda}
                          bloqueoLlamada={bloqueoLlamada}
                          onLlamar={() => llamar(fila.id, col.id)}
                          onTipificar={() => tipificar(fila.id)}
                          onSeleccionar={() => setSeleccion({ filaId: fila.id, columnaId: col.id })}
                          onEmpezarEdicion={() => { setSeleccion({ filaId: fila.id, columnaId: col.id }); setEditando({ filaId: fila.id, columnaId: col.id }); }}
                          onCambio={(v) => guardarCelda(fila.id, col.id, v, col.tipo)}
                          onSalir={alSalirDeCelda}
                        />
                      </div>
                    );
                  })}

                  <div className="flex h-9 w-12 shrink-0 items-center justify-center border-b border-slate-200">
                    {escribible && (
                      <button
                        onClick={() => eliminarFila(fila.id)}
                        className="rounded p-1 text-slate-300 opacity-0 transition group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-500"
                        title="Eliminar fila"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {filasVisibles.length === 0 && (
                <div className="border-b border-slate-200 px-4 py-8 text-center text-sm text-slate-400">
                  {busqueda ? 'Ningún registro coincide con la búsqueda' : 'Todavía no hay registros'}
                </div>
              )}

              {escribible && !busqueda && (
                <button
                  onClick={agregarFila}
                  className="flex h-9 w-full items-center gap-2 px-4 text-sm text-slate-500 hover:bg-slate-50 hover:text-blue-600"
                >
                  <Plus className="w-4 h-4" /> Agregar fila
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Pie ────────────────────────────────────────────────────────────── */}
      <div className="flex items-center gap-4 border-t border-slate-200 bg-white px-4 py-2 text-xs text-slate-500">
        <span>{filasVisibles.length} de {datos.filas.length} registros</span>
        <span>{columnas.length} columnas</span>
        {tieneTelefono && (
          <span className="flex items-center gap-1">
            <Lock className="w-3.5 h-3.5" /> Los teléfonos no se pueden ver, copiar ni descargar. Se llama por Bitrix.
          </span>
        )}
        {conectados.length > 0 && (
          <span className="ml-auto flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" />
            {conectados.length} {conectados.length === 1 ? 'persona conectada' : 'personas conectadas'}
          </span>
        )}
      </div>

      {/* ── Modales ────────────────────────────────────────────────────────── */}
      <ColumnasModal
        abierto={modal === 'columnas'}
        onCerrar={() => setModal(null)}
        hojaId={hojaId}
        columnas={columnas}
        onCambio={(nuevas) => setDatos(d => d && ({ ...d, columnas: nuevas }))}
        onError={(m) => notificar(m, 'error')}
      />

      <PermisosModal
        abierto={modal === 'permisos'}
        onCerrar={() => setModal(null)}
        hojaId={hojaId}
        onError={(m) => notificar(m, 'error')}
        onOk={(m) => notificar(m, 'ok')}
      />

      <Modal abierto={modal === 'historial'} onCerrar={() => setModal(null)} titulo="Historial de cambios" ancho="max-w-2xl">
        <HistorialPanel hojaId={hojaId} />
      </Modal>

      <Aviso mensaje={aviso?.mensaje} tipo={aviso?.tipo} onCerrar={() => setAviso(null)} />
    </div>
  );
}

function Boton({ onClick, icono: Icono, texto, destacado }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm font-medium transition ${
        destacado
          ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
      }`}
    >
      <Icono className="w-4 h-4" />
      <span className="hidden sm:inline">{texto}</span>
    </button>
  );
}
