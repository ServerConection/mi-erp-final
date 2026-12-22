import { jwtDecode } from 'jwt-decode';

// Usuarios que trabajan el Automarcador en NOVONET y VELSA. OJO: la misma lista
// está en backend/src/shared/empresaAutomarcador.js, que es la que da el permiso.
const USUARIOS_MULTIEMPRESA = new Set(['ARODRIGUEZ']);
export const EMPRESAS_AUTOMARCADOR = ['NOVONET', 'VELSA'];

export const eligeEmpresaAutomarcador = (usuario) =>
  USUARIOS_MULTIEMPRESA.has(String(usuario?.usuario || usuario?.username || '').trim().toUpperCase());

/** Empresa con la que abre el selector; null = el usuario no elige (todo sigue igual). */
export function empresaInicialAutomarcador() {
  try {
    const perfil = JSON.parse(localStorage.getItem('userProfile') || '{}');
    const usuario = { ...perfil, ...jwtDecode(localStorage.getItem('token')) };
    if (!eligeEmpresaAutomarcador(usuario)) return null;
    const propia = String(usuario.empresa || '').trim().toUpperCase();
    return EMPRESAS_AUTOMARCADOR.includes(propia) ? propia : 'NOVONET';
  } catch { return null; }
}

/** Agrega la empresa elegida a la URL. Sin empresa, la URL queda intacta. */
export const conEmpresa = (url, empresa) =>
  empresa ? `${url}${url.includes('?') ? '&' : '?'}empresa=${encodeURIComponent(empresa)}` : url;
