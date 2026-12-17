/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * CLIENTE API: Evaluaciones
 * ═══════════════════════════════════════════════════════════════════════════════
 * Mismo patrón que useHojas.js / useChat.js.
 */

const BASE = `${import.meta.env.VITE_API_URL}/api/evaluaciones`;

const cabeceras = () => ({
  Authorization: `Bearer ${localStorage.getItem('token')}`,
  'Content-Type': 'application/json',
});

async function pedir(ruta, { method = 'GET', body, blob = false } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method,
    headers: cabeceras(),
    body: body ? JSON.stringify(body) : undefined,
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
    err.resultado = data.resultado; // usado por 409 "ya respondiste"
    throw err;
  }
  return data;
}

export const evaluacionesApi = {
  listar:     () => pedir('/'),
  mias:       () => pedir('/mias'),
  seguimiento: () => pedir('/seguimiento'),
  crear:      (body) => pedir('/', { method: 'POST', body }),
  usuariosAsignables: () => pedir('/usuarios-asignables'),
  areas:      () => pedir('/areas'),
  archivar:   (id, activa) => pedir(`/${id}/archivar`, { method: 'PATCH', body: { activa } }),
  eliminar:   (id) => pedir(`/${id}`, { method: 'DELETE' }),

  detalleParaTomar: (id) => pedir(`/${id}`),
  responder:        (id, respuestas) => pedir(`/${id}/responder`, { method: 'POST', body: { respuestas } }),
  revisionPropia:   (id) => pedir(`/${id}/revision`),
  revisionUsuario:  (id, usuarioId) => pedir(`/${id}/resultados/${usuarioId}/revision`),
  certificadoUsuario: (id, usuarioId) => pedir(`/${id}/resultados/${usuarioId}/certificado`, { blob: true }),

  resultados: (id) => pedir(`/${id}/resultados`),
  exportar:   (id) => pedir(`/${id}/resultados/exportar`, { blob: true }),

  cursos: () => pedir('/cursos/lista'),
  crearCurso: async (formData) => {
    const res = await fetch(`${BASE}/cursos`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
      body: formData,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) throw new Error(data.error || `Error ${res.status}`);
    return data;
  },
  completarVideo: (id) => pedir(`/cursos/${id}/video-completado`, { method: 'POST' }),
  archivarCurso: (id, activo) => pedir(`/cursos/${id}/archivar`, { method: 'PATCH', body: { activo } }),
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
