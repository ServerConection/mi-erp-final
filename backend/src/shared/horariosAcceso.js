const EMPRESAS_HORARIOS = new Set(['NOVONET', 'VELSA']);

const normPerfil = (perfil) => String(perfil || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim()
  .toUpperCase();

const esGerenciaGeneral = (perfil) => normPerfil(perfil) === 'GERENCIA_GENERAL';

const esAdminGerencia = (perfil) => {
  const valor = normPerfil(perfil);
  // GERENCIA_GENERAL tiene alcance corporativo de lectura, pero no puede
  // cargar ni modificar horarios de ninguna empresa.
  if (valor === 'GERENCIA_GENERAL') return false;
  return valor === 'ADMINISTRADOR' || valor === 'GERENCIA' || valor === 'GERENTE' || /^GEREN(CIA|TE)[ _-]/.test(valor);
};

const esSupervisor = (perfil) => normPerfil(perfil).startsWith('SUPERVISOR');
const esLectorEspecial = (usuario) => ['JASIMBANA', 'COORDINADORTH'].includes(normPerfil(usuario));
const puedeAccederHorarios = (perfil, usuario) => esGerenciaGeneral(perfil) || esAdminGerencia(perfil) || esSupervisor(perfil) || esLectorEspecial(usuario);

function empresaHorarios(req) {
  const empresaUsuario = String(req.user?.empresa || '').trim().toUpperCase();
  const solicitada = String(req.query?.empresa || req.body?.empresa || empresaUsuario || 'NOVONET').trim().toUpperCase();
  if (esSupervisor(req.user?.perfil) && !esLectorEspecial(req.user?.usuario) && solicitada !== empresaUsuario) return null;
  return EMPRESAS_HORARIOS.has(solicitada) ? solicitada : null;
}

module.exports = {
  EMPRESAS_HORARIOS,
  normPerfil,
  esGerenciaGeneral,
  esAdminGerencia,
  esSupervisor,
  esLectorEspecial,
  puedeAccederHorarios,
  empresaHorarios,
};
