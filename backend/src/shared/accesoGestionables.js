const normalizar = (valor) => String(valor || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .trim().replace(/\s+/g, ' ').toUpperCase();

function perfilGestionables(valor) {
  const perfil = normalizar(valor);
  if (perfil === 'ADMINISTRADOR') return 'ADMINISTRADOR';
  if (perfil === 'GERENCIA' || perfil === 'GERENTE' || perfil === 'DATOS' || perfil.startsWith('GERENCIA ') || perfil.startsWith('GERENTE ')) return 'GERENCIA';
  if (perfil === 'SUPERVISOR' || perfil === 'SUPERVISORA' || perfil.startsWith('SUPERVISOR ')) return 'SUPERVISOR';
  return null;
}

function empresaGestionables(valor) {
  const empresa = normalizar(valor);
  if (empresa === 'NOVONET' || empresa.startsWith('NOVONET ')) return 'NOVONET';
  if (empresa === 'VELSA' || empresa.startsWith('VELSA ')) return 'VELSA';
  if (empresa === 'SEMILLERO' || empresa.startsWith('SEMILLERO ')) return 'SEMILLERO';
  return null;
}

const USUARIOS_GESTIONABLES = new Set(['ARODRIGUEZ', 'DCRUZ', 'JASIMBANA', 'FJNAVARRETE']);

function puedeAccederGestionables(usuario, empresaObjetivo) {
  const perfilOriginal = normalizar(usuario?.perfil || usuario?.rol);
  const perfil = perfilGestionables(usuario?.perfil || usuario?.rol);
  const objetivo = empresaGestionables(empresaObjetivo);
  const usuarioNormalizado = normalizar(usuario?.usuario || usuario?.username);

  // Cuentas de pantalla dedicadas: cada una puede operar exclusivamente el
  // reparto que le corresponde, sin depender de su perfil o empresa en BD.
  if (usuarioNormalizado === 'TVNOVO') return objetivo === 'NOVONET';
  if (usuarioNormalizado === 'TVVELSA') return objetivo === 'VELSA';
  // Usuarios puntuales con acceso completo (ver y editar) a NOVONET y VELSA.
  // OJO: la misma lista esta en el otro archivo accesoGestionables (front/back).
  if (USUARIOS_GESTIONABLES.has(usuarioNormalizado)) return objetivo === 'NOVONET' || objetivo === 'VELSA';

  // El administrador es corporativo y puede operar NOVONET y VELSA. Para
  // supervisión y gerencia se mantiene el aislamiento por empresa.
  if (perfil === 'ADMINISTRADOR' || perfilOriginal === 'DATOS') return objetivo !== null;
  if (normalizar(usuario?.perfil || usuario?.rol) === 'ANALISTA') return objetivo === 'NOVONET';

  const empresa = empresaGestionables(usuario?.empresa);

  return perfil !== null && empresa !== null && empresa === objetivo;
}

// Bolsa Leads: ADMINISTRADOR y GERENCIA, mas usuarios puntuales con acceso
// completo (ver y configurar). OJO: la misma lista esta en el frontend
// (frontend/src/utils/accesoGestionables.js).
const USUARIOS_BOLSA_LEADS = new Set(['ARODRIGUEZ', 'JASIMBANA']);
function puedeAccederBolsaLeads(usuario) {
  if (USUARIOS_BOLSA_LEADS.has(normalizar(usuario?.usuario || usuario?.username))) return true;
  return ['ADMINISTRADOR', 'GERENCIA'].includes(perfilGestionables(usuario?.perfil || usuario?.rol));
}

module.exports = { perfilGestionables, empresaGestionables, puedeAccederGestionables, puedeAccederBolsaLeads };
