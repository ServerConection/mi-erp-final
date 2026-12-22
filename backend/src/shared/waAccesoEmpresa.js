const normalizar = valor => String(valor || '').trim().toUpperCase();
const { isAuditor, AUDITOR_EMPRESAS } = require('../services/waPrivacy');

const PERFILES_MANDO_WABOT = new Set(['SUPERVISOR', 'GERENCIA', 'GERENTE', 'ANALISTA', 'ATC', 'CAPACITACION_DE']);

function esMandoWabot(usuario) {
  const perfil = normalizar(usuario?.perfil);
  return PERFILES_MANDO_WABOT.has(perfil) || /^GEREN(?:CIA|TE)[ _-]/.test(perfil);
}

function empresaVisibleWabot(usuario) {
  // ATC opera por ahora únicamente la bandeja corporativa de NOVONET.
  if (normalizar(usuario?.perfil) === 'ATC') return 'NOVONET';
  return normalizar(usuario?.empresa);
}

// Supervisores que cubren más de una empresa (ej. NOVONET + SEMILLERO).
// Env WA_EMPRESAS_EXTRA="asalvatore:SEMILLERO,otro:VELSA|SEMILLERO"
function empresasExtra(usuario) {
  const u = normalizar(usuario?.usuario);
  if (!u) return [];
  for (const par of String(process.env.WA_EMPRESAS_EXTRA || '').split(',')) {
    const [usr, emps] = par.split(':');
    if (normalizar(usr) === u) return String(emps || '').split('|').map(normalizar).filter(Boolean);
  }
  return [];
}

// Dic 2026: las empresas se unificaron. Los SUPERVISORES de estas empresas ven en
// WABOT las lineas y chats de todas. Los demas perfiles siguen con la suya.
const EMPRESAS_UNIFICADAS = ['NOVONET', 'VELSA', 'SEMILLERO'];
function esSupervisorUnificado(usuario) {
  return normalizar(usuario?.perfil) === 'SUPERVISOR' && EMPRESAS_UNIFICADAS.includes(normalizar(usuario?.empresa));
}

// Lista de empresas que el usuario puede ver en WABOT (la suya + extras).
function empresasVisiblesWabot(usuario) {
  const propias = esSupervisorUnificado(usuario) ? EMPRESAS_UNIFICADAS : [empresaVisibleWabot(usuario)];
  const auditor = isAuditor(usuario?.usuario) ? AUDITOR_EMPRESAS : [];
  return [...new Set([...propias, ...auditor, ...empresasExtra(usuario)].filter(Boolean))];
}

// Empresas de las LINEAS (pantalla Lineas): antes solo la propia, sin extras.
// Se mantiene asi para todos salvo el supervisor unificado.
function empresasLineasWabot(usuario) {
  if (esSupervisorUnificado(usuario)) return [...EMPRESAS_UNIFICADAS];
  // Auditores multiempresa (waPrivacy): tambien ven las lineas de NOVONET y VELSA.
  const auditor = isAuditor(usuario?.usuario) ? AUDITOR_EMPRESAS : [];
  return [...new Set([empresaVisibleWabot(usuario), ...auditor].filter(Boolean))];
}

// Usuarios con acceso total a WABOT (todos sus módulos, todas las empresas), como un administrador.
const USUARIOS_WABOT_TOTAL = ['jasimbana'];
function accesoTotalWabot(usuario) {
  return normalizar(usuario?.perfil) === 'ADMINISTRADOR'
    || USUARIOS_WABOT_TOTAL.includes(String(usuario?.usuario || '').trim().toLowerCase());
}
// Middleware: deja pasar a ADMINISTRADOR y a los usuarios con acceso total a WABOT.
function soloWabotTotal(req, res, next) {
  if (accesoTotalWabot(req.user)) return next();
  return res.status(403).json({ success: false, error: 'Acceso denegado. Solo los administradores pueden realizar esta accion.' });
}

module.exports = { accesoTotalWabot, soloWabotTotal, USUARIOS_WABOT_TOTAL, esMandoWabot, empresaVisibleWabot, empresasVisiblesWabot, empresasLineasWabot, esSupervisorUnificado, EMPRESAS_UNIFICADAS };
