import { jwtDecode } from 'jwt-decode';

const normalizar = (valor) => String(valor || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .trim().replace(/\s+/g, ' ').toUpperCase();

export function perfilGestionables(valor) {
  const perfil = normalizar(valor);
  if (perfil === 'ADMINISTRADOR') return 'ADMINISTRADOR';
  if (perfil === 'GERENCIA' || perfil === 'GERENTE' || perfil === 'DATOS' || perfil.startsWith('GERENCIA ') || perfil.startsWith('GERENTE ')) return 'GERENCIA';
  if (perfil === 'SUPERVISOR' || perfil === 'SUPERVISORA' || perfil.startsWith('SUPERVISOR ')) return 'SUPERVISOR';
  return null;
}

export function empresaGestionables(valor) {
  const empresa = normalizar(valor);
  if (empresa === 'NOVONET' || empresa.startsWith('NOVONET ')) return 'NOVONET';
  if (empresa === 'VELSA' || empresa.startsWith('VELSA ')) return 'VELSA';
  if (empresa === 'SEMILLERO' || empresa.startsWith('SEMILLERO ')) return 'SEMILLERO';
  return null;
}

const USUARIOS_GESTIONABLES = new Set(['ARODRIGUEZ', 'DCRUZ', 'JASIMBANA', 'FJNAVARRETE']);

export function tieneAccesoGestionables(usuario, empresaObjetivo) {
  const perfilOriginal = normalizar(usuario?.perfil || usuario?.rol);
  const perfil = perfilGestionables(usuario?.perfil || usuario?.rol);
  const objetivo = empresaGestionables(empresaObjetivo);
  const usuarioNormalizado = normalizar(usuario?.usuario || usuario?.username);

  // Cuentas de pantalla dedicadas: cada una ve y abre solamente el reparto
  // correspondiente, aunque su perfil general no sea de supervisión.
  if (usuarioNormalizado === 'TVNOVO') return objetivo === 'NOVONET';
  if (usuarioNormalizado === 'TVVELSA') return objetivo === 'VELSA';
  // Usuarios puntuales con acceso completo (ver y editar) a NOVONET y VELSA.
  // OJO: la misma lista esta en el otro archivo accesoGestionables (front/back).
  if (USUARIOS_GESTIONABLES.has(usuarioNormalizado)) return objetivo === 'NOVONET' || objetivo === 'VELSA';

  // El administrador corporativo puede operar ambos repartos, sin depender de
  // la empresa guardada en su perfil. Los demás perfiles siguen limitados a su
  // propia empresa.
  if (perfil === 'ADMINISTRADOR' || perfilOriginal === 'DATOS') return objetivo !== null;
  if (normalizar(usuario?.perfil || usuario?.rol) === 'ANALISTA') return objetivo === 'NOVONET';

  const empresa = empresaGestionables(usuario?.empresa);

  return perfil !== null && empresa !== null && empresa === objetivo;
}

export function puedeAccederGestionables(empresaObjetivo) {
  try {
    const token = localStorage.getItem('token');
    if (!token) return false;
    const tokenUser = jwtDecode(token);
    let storedUser = {};
    try {
      storedUser = JSON.parse(localStorage.getItem('userProfile') || localStorage.getItem('user') || '{}');
    } catch { /* el backend seguirá validando la identidad real */ }
    return tieneAccesoGestionables({ ...storedUser, ...tokenUser }, empresaObjetivo);
  } catch {
    return false;
  }
}

// Bolsa Leads (reparte la pauta entre empresas): ADMINISTRADOR, GERENCIA y
// usuarios puntuales. OJO: la misma lista esta en backend/src/shared/accesoGestionables.js.
const USUARIOS_BOLSA_LEADS = new Set(['ARODRIGUEZ', 'JASIMBANA']);
export function puedeAccederBolsaLeads() {
  try {
    const token = localStorage.getItem('token');
    if (!token) return false;
    const tokenUser = jwtDecode(token);
    let storedUser = {};
    try { storedUser = JSON.parse(localStorage.getItem('userProfile') || localStorage.getItem('user') || '{}'); } catch { /* el backend valida */ }
    const u = { ...storedUser, ...tokenUser };
    if (USUARIOS_BOLSA_LEADS.has(normalizar(u.usuario || u.username))) return true;
    return ['ADMINISTRADOR', 'GERENCIA'].includes(perfilGestionables(u.perfil || u.rol));
  } catch {
    return false;
  }
}
