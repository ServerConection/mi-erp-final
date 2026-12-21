const MODULOS = {
  VISTA_ASESOR: 'VistaAsesor',
  SEGUIMIENTO_VENTAS: 'SeguimientoVentas',
  INDICADORES: 'Indicadores',
  REDES: 'Redes',

  VISTA_ASESOR_VELSA: 'VistaAsesorVelsa',
  SEGUIMIENTO_VELSA: 'SeguimientoVelsa',
  INDICADORES_VELSA: 'IndicadoresVelsa',
  REDES_VELSA: 'RedesVelsa',

  RESUMEN_NOVONET: 'ResumenNovonet',
  RESUMEN_VELSA: 'ResumenVelsa',

  VENTAS: 'Ventas',
  VENTAS_FORMULARIO: 'VentasFormulario',
  RRHH: 'RRHH',
  HORARIOS: 'Horarios',
  BILLETERA: 'Billetera',
  COMISIONES: 'Comisiones',
  GUIA_COMERCIAL: 'GuiaComercial',

  BOT_AUDITOR: 'BotAuditor',

  INDICADORES_SEMILLERO: 'IndicadoresSemillero',
  INDICADORES_VENTAENLINEA: 'IndicadoresVentaenlinea',
};

const MODULOS_GERENCIALES = [
  MODULOS.VENTAS,
  MODULOS.RRHH,
  MODULOS.HORARIOS,
  MODULOS.BILLETERA,
  MODULOS.COMISIONES,
];

// CONTABILIDAD es transversal a la empresa y tiene una lista cerrada.
// Inicio y NOVONET ACCESS no requieren un permiso de modulo; se habilitan
// directamente en el frontend y en las rutas autenticadas correspondientes.
const MODULOS_CONTABILIDAD = [
  MODULOS.BILLETERA,
  MODULOS.COMISIONES,
];

// Perfil de capacitación: acceso cerrado a los dos tableros comerciales.
// WABOT se autoriza por sus propias reglas de empresa, no por este catálogo.
const MODULOS_CAPACITACION_DE = [
  MODULOS.INDICADORES,
  MODULOS.INDICADORES_VELSA,
];

// ─────────────────────────────────────────────────────────────────────────────
// PERFIL TTHH (Talento Humano) — transversal a las dos empresas
// ─────────────────────────────────────────────────────────────────────────────
// Igual alcance que GERENCIA, pero NO queda atado a la empresa del usuario:
// ve Novonet Y Velsa al mismo tiempo. Por eso se resuelve antes del lookup por
// empresa en obtenerPermisosUsuario() — si dependiera del map por empresa,
// un TTHH de Novonet no vería Velsa y viceversa.
//
// Antes de este cambio TTHH no existía en el map y caía al fallback USUARIO,
// así que solo veía Vista Asesor / Seguimiento de su propia empresa.
//
// QUÉ NO INCLUYE, a propósito:
//   - Broadcast y WaBot: son de ENVÍO masivo a clientes, no de consulta.
//   - No se toca soloAdmin: TTHH sigue sin poder entrar a lo de administrador.
// Si más adelante se quiere dar broadcast a TTHH, hay que tocar además
// forEmpresa() en frontend/src/layouts/DashboardLayout.jsx.
const MODULOS_TTHH = [
  // Novonet
  MODULOS.VISTA_ASESOR,
  MODULOS.SEGUIMIENTO_VENTAS,
  MODULOS.INDICADORES,
  MODULOS.REDES,
  MODULOS.RESUMEN_NOVONET,
  // Velsa
  MODULOS.VISTA_ASESOR_VELSA,
  MODULOS.SEGUIMIENTO_VELSA,
  MODULOS.INDICADORES_VELSA,
  MODULOS.RESUMEN_VELSA,
  // Transversales
  MODULOS.VENTAS_FORMULARIO,
  MODULOS.GUIA_COMERCIAL,
  MODULOS.BOT_AUDITOR,
  ...MODULOS_GERENCIALES,
];

const PERMISOS_POR_EMPRESA_PERFIL = {
  NOVONET: {
    TV: [MODULOS.SEGUIMIENTO_VENTAS, MODULOS.INDICADORES],
    USUARIO: [
      MODULOS.VISTA_ASESOR,
      MODULOS.SEGUIMIENTO_VENTAS,
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
    ],
    // 👁️ CONSULTOR: solo puede ver el reporte de Redes
    CONSULTOR: [
      MODULOS.REDES,   // reactivado SOLO para WinTracker (2026-08)
      MODULOS.BOT_AUDITOR,
    ],
    SUPERVISOR: [
      MODULOS.VISTA_ASESOR,
      MODULOS.SEGUIMIENTO_VENTAS,
      MODULOS.INDICADORES,
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.BOT_AUDITOR,
    ],
    // ✅ FIX: Se agregó GUIA_COMERCIAL que faltaba en ANALISTA NOVONET
    ANALISTA: [
      MODULOS.VISTA_ASESOR,
      MODULOS.SEGUIMIENTO_VENTAS,
      MODULOS.INDICADORES,
      MODULOS.REDES,   // reactivado SOLO para WinTracker (2026-08)
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.RESUMEN_NOVONET,
      MODULOS.RESUMEN_VELSA,
      MODULOS.BOT_AUDITOR,
      ...MODULOS_GERENCIALES,
    ],
    GERENCIA: [
      MODULOS.VISTA_ASESOR,
      MODULOS.SEGUIMIENTO_VENTAS,
      MODULOS.INDICADORES,
      MODULOS.REDES,   // reactivado SOLO para WinTracker (2026-08)
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.RESUMEN_NOVONET,
      MODULOS.RESUMEN_VELSA,
      MODULOS.BOT_AUDITOR,
      ...MODULOS_GERENCIALES,
    ],
    ADMINISTRADOR: [
      MODULOS.VISTA_ASESOR,
      MODULOS.SEGUIMIENTO_VENTAS,
      MODULOS.INDICADORES,
      MODULOS.REDES,   // reactivado SOLO para WinTracker (2026-08)
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.RESUMEN_NOVONET,
      MODULOS.RESUMEN_VELSA,
      MODULOS.BOT_AUDITOR,
      ...MODULOS_GERENCIALES,
    ],
  },
  VELSA: {
    TV: [MODULOS.SEGUIMIENTO_VELSA, MODULOS.INDICADORES_VELSA],
    USUARIO: [
      MODULOS.VISTA_ASESOR_VELSA,
      MODULOS.SEGUIMIENTO_VELSA,
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
    ],
    // 👁️ CONSULTOR: solo puede ver el reporte de Redes (VELSA)
    CONSULTOR: [
      MODULOS.REDES_VELSA,   // reactivado (Redes, 2026-08-19)
      MODULOS.BOT_AUDITOR,
    ],
    SUPERVISOR: [
      MODULOS.VISTA_ASESOR_VELSA,
      MODULOS.SEGUIMIENTO_VELSA,
      MODULOS.INDICADORES_VELSA,
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.BOT_AUDITOR,
    ],
    ANALISTA: [
      MODULOS.VISTA_ASESOR_VELSA,
      MODULOS.SEGUIMIENTO_VELSA,
      MODULOS.INDICADORES_VELSA,
      MODULOS.REDES_VELSA,   // reactivado (Redes, 2026-08-19)
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.RESUMEN_NOVONET,
      MODULOS.RESUMEN_VELSA,
      MODULOS.BOT_AUDITOR,
      ...MODULOS_GERENCIALES,
    ],
    GERENCIA: [
      MODULOS.VISTA_ASESOR_VELSA,
      MODULOS.SEGUIMIENTO_VELSA,
      MODULOS.INDICADORES_VELSA,
      MODULOS.REDES_VELSA,   // reactivado (Redes, 2026-08-19)
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.RESUMEN_NOVONET,
      MODULOS.RESUMEN_VELSA,
      MODULOS.BOT_AUDITOR,
      ...MODULOS_GERENCIALES,
    ],
    ADMINISTRADOR: [
      MODULOS.VISTA_ASESOR_VELSA,
      MODULOS.SEGUIMIENTO_VELSA,
      MODULOS.INDICADORES_VELSA,
      MODULOS.REDES_VELSA,   // reactivado (Redes, 2026-08-19)
      MODULOS.VENTAS_FORMULARIO,
      MODULOS.GUIA_COMERCIAL,
      MODULOS.RESUMEN_NOVONET,
      MODULOS.RESUMEN_VELSA,
      MODULOS.BOT_AUDITOR,
      ...MODULOS_GERENCIALES,
    ],
  },
  // SEMILLERO: sin este bloque los usuarios de Semillero recibían permisos []
  // y el frontend los devolvía al login después del OTP.
  SEMILLERO: {
    USUARIO: [
      MODULOS.INDICADORES_SEMILLERO,
    ],
  },
  VENTAENLINEA: {
    USUARIO: [
      MODULOS.INDICADORES_VENTAENLINEA,
    ],
    SUPERVISOR: [
      MODULOS.INDICADORES_VENTAENLINEA,
    ],
  },
};

// Modulos extra para usuarios puntuales, sumados a los de su perfil y empresa.
const MODULOS_EXTRA_POR_USUARIO = {
  ARODRIGUEZ: [MODULOS.INDICADORES, MODULOS.INDICADORES_VELSA],
  DCRUZ: [MODULOS.INDICADORES, MODULOS.INDICADORES_VELSA],
  JASIMBANA: [MODULOS.INDICADORES, MODULOS.INDICADORES_VELSA],
};

function obtenerPermisosUsuario(empresa, perfil, usuario) {
  const base = permisosPorPerfil(empresa, perfil);
  const extra = MODULOS_EXTRA_POR_USUARIO[String(usuario || '').trim().toUpperCase()];
  return extra ? [...new Set([...base, ...extra])] : base;
}

function permisosPorPerfil(empresa, perfil) {
  const empresaNorm = empresa?.toUpperCase();
  const perfilRecibido = String(perfil || '').trim().toUpperCase();
  // Las cuentas históricas usan GERENCIA, GERENTE y cargos derivados como
  // GERENCIA COMERCIAL, GERENTE GENERAL o GERENCIA_FINANCIERA. Todos heredan
  // el mismo catálogo funcional de GERENCIA de su empresa.
  const perfilNorm = perfilRecibido === 'GERENCIA'
    || perfilRecibido === 'GERENTE'
    || /^GEREN(?:CIA|TE)[ _-]/.test(perfilRecibido)
    ? 'GERENCIA'
    : perfilRecibido;

  if (perfilNorm === 'ADMINISTRADOR') {
    return Object.values(MODULOS);
  }

  // Direccion corporativa: union de los permisos de GERENCIA de NOVONET y
  // VELSA. No hereda herramientas tecnicas exclusivas de ADMINISTRADOR.
  if (perfilNorm === 'DATOS') {
    return [...new Set([
      ...PERMISOS_POR_EMPRESA_PERFIL.NOVONET.GERENCIA,
      ...PERMISOS_POR_EMPRESA_PERFIL.VELSA.GERENCIA,
    ])];
  }

  // TTHH es transversal: se resuelve ANTES del lookup por empresa, para que
  // vea Novonet y Velsa sin importar a qué empresa pertenece su usuario.
  // Se devuelve una copia para que nadie pueda mutar MODULOS_TTHH por
  // referencia desde afuera.
  if (perfilNorm === 'TTHH') {
    return [...MODULOS_TTHH];
  }

  if (perfilNorm === 'CONTABILIDAD') {
    return [...MODULOS_CONTABILIDAD];
  }

  if (perfilNorm === 'CAPACITACION_DE') {
    return [...MODULOS_CAPACITACION_DE];
  }

  // Dic 2026 (empresas unificadas): el SUPERVISOR de NOVONET, VELSA o SEMILLERO
  // ve Vista Asesor de NOVONET y de VELSA. El resto de sus modulos no cambia.
  if (perfilNorm === 'SUPERVISOR' && ['NOVONET', 'VELSA', 'SEMILLERO'].includes(empresaNorm)) {
    const propios = PERMISOS_POR_EMPRESA_PERFIL[empresaNorm]?.SUPERVISOR
      || PERMISOS_POR_EMPRESA_PERFIL[empresaNorm]?.USUARIO || [];
    return [...new Set([...propios, MODULOS.VISTA_ASESOR, MODULOS.VISTA_ASESOR_VELSA])];
  }

  if (!PERMISOS_POR_EMPRESA_PERFIL[empresaNorm]) {
    console.warn(`⚠️ Empresa no configurada: ${empresaNorm}`);
    return [];
  }

  if (!PERMISOS_POR_EMPRESA_PERFIL[empresaNorm][perfilNorm]) {
    console.warn(`⚠️ Perfil no configurado para ${empresaNorm}: ${perfilNorm} → fallback USUARIO`);
    return PERMISOS_POR_EMPRESA_PERFIL[empresaNorm]['USUARIO'] || [];
  }

  return PERMISOS_POR_EMPRESA_PERFIL[empresaNorm][perfilNorm];
}

function puedeAccederAlModulo(empresa, perfil, modulo, usuario) {
  return obtenerPermisosUsuario(empresa, perfil, usuario).includes(modulo);
}

module.exports = {
  MODULOS,
  PERMISOS_POR_EMPRESA_PERFIL,
  obtenerPermisosUsuario,
  puedeAccederAlModulo,
};
