/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * CLIENTE API + SOCKET: Archivos Compartidos
 * ═══════════════════════════════════════════════════════════════════════════════
 * Todo lo que habla con /api/hojas pasa por aquí. Un solo lugar donde tocar la
 * URL, el token y el manejo de errores.
 */

import { useCallback, useEffect, useRef } from 'react';
import { getSocketCompartido } from '../utils/socketCompartido';

const BASE = `${import.meta.env.VITE_API_URL}/api/hojas`;

const cabeceras = (json = true) => {
  const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
  if (json) h['Content-Type'] = 'application/json';
  return h;
};

/** Lanza un Error con el mensaje que devolvió el backend, no un genérico. */
async function pedir(ruta, { method = 'GET', body, blob = false, form } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method,
    headers: form ? cabeceras(false) : cabeceras(),
    body: form || (body ? JSON.stringify(body) : undefined),
  });

  if (blob) {
    if (!res.ok) throw new Error('No se pudo generar el archivo');
    return res.blob();
  }

  let data = {};
  try { data = await res.json(); } catch { /* respuesta sin cuerpo */ }

  if (!res.ok || data.success === false) {
    const err = new Error(data.error || `Error ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Arma el query string dejando fuera lo vacío, para no mandar ?empresa=&q= */
const consulta = (obj = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null && v !== '') p.set(k, v);
  }
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const hojasApi = {
  // Los filtros se resuelven en el servidor: filtrar en el navegador solo
  // funciona mientras quepan todos los archivos en memoria.
  listar:    (filtros = {}) => pedir(`/${consulta(filtros)}`),
  filtros:   ()             => pedir('/filtros'),
  auditoria: (f = {})       => pedir(`/auditoria${consulta(f)}`),
  auditoriaCsv: (f = {})    => pedir(`/auditoria${consulta({ ...f, formato: 'csv' })}`, { blob: true }),
  crear:     (body)       => pedir('/', { method: 'POST', body }),
  detalle:   (id)         => pedir(`/${id}`),
  editar:    (id, body)   => pedir(`/${id}`, { method: 'PATCH', body }),
  archivar:  (id, archivar = true) => pedir(`/${id}/archivar`, { method: 'PATCH', body: { archivar } }),

  usuarios:  (q = '')     => pedir(`/usuarios${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  permisos:  (id)               => pedir(`/${id}/permisos`),
  compartir: (id, usuarioId, nivel) =>
    pedir(`/${id}/permisos`, { method: 'PUT', body: { usuarioId, nivel } }),
  quitarAcceso: (id, usuarioId) =>
    pedir(`/${id}/permisos/${usuarioId}`, { method: 'DELETE' }),

  crearColumna:    (id, body)       => pedir(`/${id}/columnas`, { method: 'POST', body }),
  editarColumna:   (id, colId, body) => pedir(`/${id}/columnas/${colId}`, { method: 'PATCH', body }),
  eliminarColumna: (id, colId)      => pedir(`/${id}/columnas/${colId}`, { method: 'DELETE' }),

  crearFila:    (id)          => pedir(`/${id}/filas`, { method: 'POST' }),
  eliminarFila: (id, filaId)  => pedir(`/${id}/filas/${filaId}`, { method: 'DELETE' }),

  guardarCelda: (id, filaId, columnaId, valor) =>
    pedir(`/${id}/celdas`, { method: 'PUT', body: { filaId, columnaId, valor } }),

  historial: (id) => pedir(`/${id}/historial`),

  // Botón de llamada (columnas TELEFONO): el navegador solo manda la fila.
  estadoAutomarcador: ()                   => pedir('/automarcador/estado'),
  llamar:             (id, filaId, columnaId) => pedir(`/${id}/filas/${filaId}/llamar`, { method: 'POST', body: { columnaId } }),
  estadoLlamada:      (id, itemId)         => pedir(`/${id}/llamadas/${itemId}`),
  exportar:  (id) => pedir(`/${id}/exportar`, { blob: true }),
  importar:  (id, archivo) => {
    const form = new FormData();
    form.append('archivo', archivo);
    return pedir(`/${id}/importar`, { method: 'POST', form });
  },
};

// ══════════════════════════════════════════════════════════════════════════════
// SOCKET
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Una sola conexión para toda la app, compartida entre pestañas del módulo.
 * Abrir un socket por componente satura el navegador y el servidor.
 */
let socketCompartido = null;

function obtenerSocket() {
  if (socketCompartido?.connected || socketCompartido?.connecting) return socketCompartido;

  // Socket unico de la app (ver utils/socketCompartido.js).
  socketCompartido = getSocketCompartido();
  return socketCompartido;
}

/**
 * Conecta a la sala de una hoja y devuelve el socket ya suscrito.
 * `manejadores` es un objeto { 'hoja:celda': fn, 'hoja:presencia': fn, ... }.
 *
 * Se vuelve a emitir `hoja:entrar` en cada reconexión: si el servidor se
 * reinició, la sala se rearma sola sin que el usuario note nada.
 */
export function useSocketHoja(hojaId, manejadores) {
  // Ref para que cambiar los manejadores no re-suscriba el socket entero.
  // Se actualiza en un efecto (no durante el render) para no leer/escribir
  // refs mientras React está renderizando.
  const refManejadores = useRef(manejadores);
  useEffect(() => { refManejadores.current = manejadores; });

  useEffect(() => {
    if (!hojaId) return undefined;

    const socket = obtenerSocket();
    const entrar = () => socket.emit('hoja:entrar', { hojaId });

    const eventos = [
      'hoja:celda', 'hoja:fila-creada', 'hoja:fila-eliminada',
      'hoja:columna-creada', 'hoja:columna-editada', 'hoja:columna-eliminada',
      'hoja:presencia', 'hoja:foco', 'hoja:permisos',
      'hoja:actualizada', 'hoja:archivada', 'hoja:recargar', 'hoja:denegado',
    ];

    const despachar = {};
    for (const evento of eventos) {
      despachar[evento] = (payload) => refManejadores.current?.[evento]?.(payload);
      socket.on(evento, despachar[evento]);
    }

    socket.on('connect', entrar);
    if (socket.connected) entrar();

    return () => {
      socket.emit('hoja:salir', { hojaId });
      socket.off('connect', entrar);
      for (const evento of eventos) socket.off(evento, despachar[evento]);
    };
  }, [hojaId]);

  const avisarFoco = useCallback((filaId, columnaId) => {
    if (!hojaId) return;
    obtenerSocket().emit('hoja:foco', { hojaId, filaId, columnaId });
  }, [hojaId]);

  return { avisarFoco };
}

// ══════════════════════════════════════════════════════════════════════════════
// UTILIDADES COMPARTIDAS
// ══════════════════════════════════════════════════════════════════════════════

/** ¿Este nivel permite escribir? */
export const puedeEditar = (nivel) => ['ADMIN', 'DUENO', 'EDITOR'].includes(nivel);
/** ¿Este nivel permite tocar columnas y permisos? */
export const esDueno     = (nivel) => ['ADMIN', 'DUENO'].includes(nivel);

export const ETIQUETA_NIVEL = {
  ADMIN:  'Administrador',
  DUENO:  'Creador',
  EDITOR: 'Puede editar',
  LECTOR: 'Solo lectura',
};

/** Descarga un blob con el nombre indicado. */
export function descargar(blob, nombre) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Máscara de teléfono para pintar al instante lo que la persona acaba de
 * escribir, sin esperar al servidor. Misma forma que hojas.service.js:
 * "0991234548" → "099 ••• ••48". El servidor nunca devuelve el número completo.
 */
export function mascaraTelefono(valor) {
  if (valor === null || valor === undefined || valor === '') return valor ?? null;
  let d = String(valor).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^5930\d{8,9}$/.test(d)) d = `593${d.slice(4)}`;
  const local = /^593\d{8,9}$/.test(d) ? `0${d.slice(3)}` : d;
  if (local.length < 5) return '•••• ••';
  return `${local.slice(0, 3)} ••• ••${local.slice(-2)}`;
}

/**
 * Solo ADMINISTRADOR y GERENCIA (GERENTE y cargos derivados) descargan.
 * Misma regla que backend/src/middleware/hojasAcceso.js, que es la que manda:
 * esto solo oculta los botones.
 */
export function perfilPuedeDescargar() {
  try {
    const p = String(JSON.parse(localStorage.getItem('userProfile') || '{}')?.perfil || '').trim().toUpperCase();
    return p === 'ADMINISTRADOR' || /^GEREN(?:CIA|TE)(?:$|[ _-])/.test(p);
  } catch { return false; }
}
