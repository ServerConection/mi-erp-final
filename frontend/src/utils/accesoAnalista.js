export const RUTAS_WABOT_MASIVOS = new Set([
  '/whatsapp/lineas', '/whatsapp/inbox', '/whatsapp/campanas',
  '/whatsapp/chatbots', '/whatsapp/contactos', '/whatsapp/respaldos',
  '/whatsapp/presentacion', '/whatsapp/control-lineas',
]);

export const RUTAS_ANALISTA = new Set([
  '/', '/indicadores', '/reporte-detalle-novonet', '/comparativa-supervisores',
  '/indicadores-velsa', '/indicadores-semillero', '/indicadores-ventaenlinea', '/reporte-detalle-semillero', '/reporte-detalle-ventaenlinea', '/reporte-detalle-velsa',
  '/vista-asesor', '/vista-asesor-velsa', '/seguimiento-ventas', '/seguimiento-velsa',
  '/redes', '/redes-velsa', '/ventas', '/nueva-venta',
  '/gestionables-asesores', ...RUTAS_WABOT_MASIVOS,
  '/automarcador', '/llamadas-whatsapp',
  '/archivos-compartidos', '/evaluaciones',
  '/comisiones',
  '/auditoria-bots',
]);

// Rutas extra para analistas puntuales (mismos permisos que arodriguez).
const RUTAS_EXTRA_ANALISTA = {
  JASIMBANA: new Set(['/gestionables-velsa', '/bolsa-leads', '/bolsa-leads/costos', '/bolsa-leads/analisis',
    // Todos los módulos de WABOT.
    '/whatsapp/mi-tablero', '/whatsapp/numeros-bloqueados', '/whatsapp/plantillas', '/whatsapp/llamadas',
    '/whatsapp/uso', '/whatsapp/apertura-chats', '/bot-vendedor', '/bot-atc']),
};

export const rutaPermitidaAnalista = (ruta, usuario) =>
  RUTAS_ANALISTA.has(ruta) || !!RUTAS_EXTRA_ANALISTA[String(usuario || '').trim().toUpperCase()]?.has(ruta);

export const rutaPermitidaAtc = (ruta) =>
  ruta === '/' ||
  ruta === '/chat' ||
  ruta === '/tareas' ||
  ruta === '/evaluaciones' ||
  ruta === '/vista-backoffice' ||
  ruta === '/indicadores' ||
  ruta === '/reporte-detalle-novonet' ||
  ruta === '/comparativa-supervisores' ||
  ruta === '/indicadores-velsa' ||
  ruta === '/indicadores-semillero' ||
  ruta === '/reporte-detalle-semillero' ||
  ruta === '/indicadores-ventaenlinea' ||
  ruta === '/reporte-detalle-ventaenlinea' ||
  ruta === '/reporte-detalle-velsa' ||
  RUTAS_WABOT_MASIVOS.has(ruta);
