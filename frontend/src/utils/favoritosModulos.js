// ─────────────────────────────────────────────────────────────────────────────
// FAVORITOS: conteo de visitas por módulo, por usuario (2026-12-17)
// ─────────────────────────────────────────────────────────────────────────────
// Se guarda en localStorage del navegador, separado por usuario.
// Limitación conocida: el conteo no viaja entre computadoras. Si se necesita,
// se puede migrar al backend usando el registro de accesos (/api/wa/uso/acceso).

const PREFIJO = 'erp_visitas_modulos';
export const EVENTO_FAVORITOS = 'erp-favoritos-actualizados';

const clave = (usuario) => `${PREFIJO}:${String(usuario || 'anonimo').trim().toLowerCase()}`;

export function leerVisitas(usuario) {
  try {
    const datos = JSON.parse(localStorage.getItem(clave(usuario)) || '{}');
    return datos && typeof datos === 'object' ? datos : {};
  } catch {
    return {};
  }
}

// Suma una visita a la ruta. Guarda también la fecha para desempatar.
export function registrarVisita(usuario, ruta) {
  if (!ruta) return;
  try {
    const visitas = leerVisitas(usuario);
    const actual = visitas[ruta] || { n: 0, ultima: 0 };
    visitas[ruta] = { n: actual.n + 1, ultima: Date.now() };
    localStorage.setItem(clave(usuario), JSON.stringify(visitas));
    window.dispatchEvent(new Event(EVENTO_FAVORITOS));
  } catch {
    // localStorage lleno o bloqueado: los favoritos simplemente no se actualizan.
  }
}

// Devuelve los `limite` ítems más visitados de la lista recibida.
// `items` ya debe venir filtrado por permisos, así nunca se muestra un módulo prohibido.
export function obtenerFavoritos(usuario, items, limite = 6, excluir = ['/']) {
  const visitas = leerVisitas(usuario);
  return items
    .filter((it) => it.path && !excluir.includes(it.path) && visitas[it.path]?.n > 0)
    .sort((a, b) =>
      (visitas[b.path].n - visitas[a.path].n) ||
      (visitas[b.path].ultima - visitas[a.path].ultima))
    .slice(0, limite);
}
