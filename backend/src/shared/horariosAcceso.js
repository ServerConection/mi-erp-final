const EMPRESAS_HORARIOS = new Set(['NOVONET', 'VELSA']);

const normPerfil = (perfil) => String(perfil || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim()
  .toUpperCase();

const esPerfilDatos = (perfil) => normPerfil(perfil) === 'DATOS';

const esAdminGerencia = (perfil) => {
  const valor = normPerfil(perfil);
  // DATOS tiene alcance corporativo de lectura, pero no puede
  // cargar ni modificar horarios de ninguna empresa.
  if (valor === 'DATOS') return false;
  return valor === 'ADMINISTRADOR' || valor === 'GERENCIA' || valor === 'GERENTE' || /^GEREN(CIA|TE)[ _-]/.test(valor);
};

const esSupervisor = (perfil) => normPerfil(perfil).startsWith('SUPERVISOR');
const LECTORES_ESPECIALES = new Set([
  'JASIMBANA',
  'COORDINADORTH',
  'ACTACORDINADOR',
  'ASISTENTETH',
  'RECLUTAMIENTO',
]);
const esLectorEspecial = (usuario) => LECTORES_ESPECIALES.has(normPerfil(usuario));
const puedeAccederHorarios = (perfil, usuario) => esPerfilDatos(perfil) || esAdminGerencia(perfil) || esSupervisor(perfil) || esLectorEspecial(usuario);

function empresaHorarios(req) {
  const empresaUsuario = String(req.user?.empresa || '').trim().toUpperCase();
  const solicitada = String(req.query?.empresa || req.body?.empresa || empresaUsuario || 'NOVONET').trim().toUpperCase();
  if (esSupervisor(req.user?.perfil) && !esLectorEspecial(req.user?.usuario) && solicitada !== empresaUsuario) return null;
  return EMPRESAS_HORARIOS.has(solicitada) ? solicitada : null;
}

module.exports = {
  EMPRESAS_HORARIOS,
  normPerfil,
  esPerfilDatos,
  esAdminGerencia,
  esSupervisor,
  esLectorEspecial,
  puedeAccederHorarios,
  empresaHorarios,
};
