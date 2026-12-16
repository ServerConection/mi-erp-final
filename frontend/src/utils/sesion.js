/**
 * MANEJO DE SESIÓN EXPIRADA
 *
 * Cuando el backend responde 401, el token ya no sirve. En vez de dejar
 * pantallas a medias (tablas vacías, cuadros en cero), se cierra la sesión
 * y se manda al login.
 *
 * Antes esto no existía: el usuario veía el dashboard cargado pero los
 * módulos que sí exigen JWT salían vacíos, sin explicación. Pasaba solo en
 * los dispositivos con la sesión vieja, que es lo que lo hacía confuso.
 */

// 'userProfile' es la clave real que usan Login.jsx / DashboardLayout.jsx.
// 'user' y 'permisos' quedan por el hook viejo (useAuth.js) que también
// las usa en algunos puntos sueltos — no cuesta nada limpiarlas también.
const CLAVES = ['token', 'userProfile', 'user', 'permisos'];

let yaRedirigiendo = false;   // evita bucles si varias llamadas fallan a la vez

/** Borra la sesión y manda al login con un aviso. */
export function cerrarSesionPorTokenExpirado(motivo = 'Tu sesión expiró') {
  if (yaRedirigiendo) return;
  yaRedirigiendo = true;

  CLAVES.forEach(k => localStorage.removeItem(k));

  try {
    sessionStorage.setItem('__motivo_logout__', motivo);
  } catch (_) { /* modo privado: no es crítico */ }

  // replace y no href: así el botón "atrás" no devuelve a una pantalla muerta
  window.location.replace('/login');
}

/**
 * INTERCEPTOR GLOBAL DE SESIÓN
 *
 * El ERP tiene ~190 llamadas fetch() repartidas en decenas de páginas, y
 * solo un par de ellas pasan por fetchConSesion(). Migrar todas es
 * demasiado riesgo para "ya mismo" — en vez de eso, se parchea window.fetch
 * una sola vez al arrancar la app: cualquier 401 que devuelva NUESTRO
 * backend (no APIs externas) fuerza el cierre de sesión, sin importar
 * desde qué archivo salió el fetch.
 *
 * Se excluyen los endpoints de login/OTP: un 401 ahí es "clave incorrecta",
 * no "sesión vencida", y no debe disparar el cierre.
 */
const RUTAS_LOGIN_EXCLUIDAS = ['/api/otp/login', '/api/otp/verify-otp', '/api/auth/login'];

/**
 * ¿La URL apunta a NUESTRO backend?
 *
 * El comentario de arriba siempre dijo "no APIs externas", pero el código no
 * lo comprobaba: cualquier 401 de cualquier host (Ollama, Bitrix, un CDN con
 * auth, etc.) cerraba la sesión del usuario. Aquí sí se comprueba.
 *
 * Se aceptan tanto URLs absolutas contra VITE_API_URL como rutas relativas
 * que empiecen por /api (el gateway del mismo origen).
 */
function esNuestroBackend(url) {
  if (!url) return false;
  try {
    const base = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
    const absoluta = /^https?:\/\//i.test(url);

    if (!absoluta) return url.startsWith('/api');
    if (base && url.startsWith(base)) return true;

    // Mismo origen que la app: también es nuestro backend.
    return new URL(url).origin === window.location.origin;
  } catch (_) {
    return false;
  }
}

/**
 * INYECCION AUTOMATICA DEL BEARER
 *
 * El ERP tiene ~190 fetch() sueltos y solo un punado manda el header
 * Authorization. Al cerrar con token los endpoints de /api/indicadores y
 * /api/indicadores-velsa (antes publicos), todos esos fetch se caerian con 401.
 * En vez de tocar 190 llamadas una por una — que es donde se olvida alguna y se
 * rompe una pantalla — el mismo interceptor que ya vigila los 401 agrega el
 * Bearer a cualquier request dirigida a NUESTRO backend.
 *
 * Reglas: no pisa un Authorization puesto a mano, no toca APIs externas y no
 * toca las rutas de login/OTP (ahi todavia no hay token).
 */
function inyectarAuth(args) {
  try {
    const token = localStorage.getItem('token');
    if (!token) return args;

    const entrada = args[0];
    if (typeof entrada !== 'string') return args;   // Request(): se deja igual
    if (!esNuestroBackend(entrada)) return args;
    if (RUTAS_LOGIN_EXCLUIDAS.some(r => entrada.includes(r))) return args;

    const init    = { ...(args[1] || {}) };
    const headers = new Headers(init.headers || {});
    if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    init.headers = headers;

    return [entrada, init, ...args.slice(2)];
  } catch (_) {
    return args;   // nunca romper el fetch por esto
  }
}

let interceptorInstalado = false;

function notificarActividadFetch(delta) {
  const actual = Number(window.__erpPeticionesPendientes || 0);
  window.__erpPeticionesPendientes = Math.max(0, actual + delta);
  window.dispatchEvent(new CustomEvent('erp-peticiones-cambio', {
    detail: { pendientes: window.__erpPeticionesPendientes },
  }));
}

export function instalarInterceptorSesion() {
  if (interceptorInstalado) return;
  interceptorInstalado = true;

  const fetchOriginal = window.fetch.bind(window);

  window.fetch = async (...args) => {
    const entradaInicial = args[0];
    const urlInicial = typeof entradaInicial === 'string' ? entradaInicial : (entradaInicial?.url || '');
    const rastrear = esNuestroBackend(urlInicial) && !RUTAS_LOGIN_EXCLUIDAS.some(r => urlInicial.includes(r));

    if (rastrear) notificarActividadFetch(1);

    let respuesta;
    try {
      respuesta = await fetchOriginal(...inyectarAuth(args));

      try {
        const entrada = args[0];
        const url = typeof entrada === 'string' ? entrada : (entrada?.url || '');
        const esRutaExcluida = RUTAS_LOGIN_EXCLUIDAS.some(r => url.includes(r));
        const habiaSesion = !!localStorage.getItem('token');

        if (respuesta.status === 401 && !esRutaExcluida && habiaSesion && esNuestroBackend(url)) {
          // Un 401 aislado por una ruta mal configurada no demuestra que toda
          // la sesion haya expirado. Solo cerramos cuando el backend confirma
          // que el JWT ya no sirve o que su usuario dejo de existir.
          let detalle = '';
          try { detalle = String((await respuesta.clone().json())?.error || '').toLowerCase(); } catch (_) { /* sin JSON */ }
          const tokenInservible = detalle.includes('token expirado')
            || detalle.includes('token invalido')
            || detalle.includes('token inválido')
            || detalle.includes('usuario no encontrado');
          if (tokenInservible) {
            cerrarSesionPorTokenExpirado('Tu sesión expiró. Inicia sesión de nuevo.');
          }
        }
      } catch (_) { /* nunca romper el fetch original por esto */ }

      return respuesta;
    } finally {
      if (rastrear) notificarActividadFetch(-1);
    }
  };
}

/**
 * Cabeceras de autenticación para los fetch() sueltos que no pueden pasar
 * por fetchConSesion (por ejemplo, los que van dentro de un Promise.all
 * encadenado con .then). Devuelve {} si no hay token.
 */
export function cabecerasSesion() {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * fetch con sesión: agrega el Bearer y cierra sesión si el backend
 * responde 401. Devuelve la Response tal cual para el resto de casos.
 */
export async function fetchConSesion(url, opciones = {}) {
  const token = localStorage.getItem('token');
  const res = await fetch(url, {
    ...opciones,
    headers: {
      ...(opciones.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (res.status === 401) {
    cerrarSesionPorTokenExpirado();
    throw new Error('Sesión expirada');
  }
  return res;
}
