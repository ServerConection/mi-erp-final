import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import WhatsAppSupportButton from "./components/WhatsAppSupportButton";
import ChatTareasFloatingButtons from "./components/ChatTareasFloatingButtons";
import AlertaNavidad from "./components/AlertaNavidad"; // Saludo de Navidad: solo 2026-12-24
// import HalloweenGhost from "./components/HalloweenGhost"; // Halloween desactivado
import LogoLoader from "./components/LogoLoader";
import GlobalModuleLoader from "./components/GlobalModuleLoader";
import { puedeAccederGestionables, puedeAccederBolsaLeads } from './utils/accesoGestionables';
import { puedeAccederAdministracion, puedeAccederBilletera, puedeAccederComisiones, puedeAccederHorarios } from './utils/accesoAdministracion';
import { puedeAccederAutomarcador } from './utils/accesoAutomarcador';

// Páginas ligeras — se cargan siempre (login + shell + home)
import Login          from "./pages/Login";
import DashboardLayout from "./layouts/DashboardLayout";
import HomeModules    from "./pages/HomeModules";
// Módulos con exports nombrados — pequeños, se mantienen estáticos
// Páginas pesadas → carga diferida (code splitting)
// El browser descarga el chunk solo cuando el usuario navega a esa ruta
const Indicadores          = lazy(() => import("./pages/Indicadores"));
const Horarios             = lazy(() => import("./pages/Horarios"));
const Soporte              = lazy(() => import("./pages/Soporte"));
const LlamadasWhatsappCampanas = lazy(() => import("./pages/LlamadasWhatsappCampanas"));
const PilotoLlamadas       = lazy(() => import("./pages/PilotoLlamadas"));
const IndicadoresVelsa     = lazy(() => import("./pages/IndicadoresVelsa"));
const ComparativaSupervisores = lazy(() => import("./pages/ComparativaSupervisores"));
const Seguimientoventas    = lazy(() => import("./pages/Seguimientoventas"));
const Redes                = lazy(() => import("./pages/Redes"));
const RedesVelsa           = lazy(() => import("./pages/RedesVelsa"));
const VistaAsesor          = lazy(() => import("./pages/VistaAsesor"));
const Seguimientovelsa     = lazy(() => import("./pages/Seguimientovelsa"));
const VistaAsesorVelsa     = lazy(() => import("./pages/VistaAsesorVelsa"));
const Notificaciones       = lazy(() => import("./pages/Notificaciones"));
const BroadcastPanel       = lazy(() => import("./pages/BroadcastPanel"));
const Guiaplanesmarzo      = lazy(() => import("./pages/Guiaplanesmarzo"));
const TVMode               = lazy(() => import("./pages/TVMode"));
const AppSheetModule       = lazy(() => import("./pages/AppSheetModule"));
const Ventas               = lazy(() => import("./pages/VentasFormulario"));
const ResumenNovonet       = lazy(() => import("./pages/ResumenNovonet"));
const ResumenVelsa         = lazy(() => import("./pages/ResumenVelsa"));
const JotFormulario        = lazy(() => import("./pages/JotFormulario"));
const CoverageChecker      = lazy(() => import("./pages/CoverageChecker"));
const Llamadas = lazy(() => import("./pages/Llamadas"));
const Automarcador         = lazy(() => import("./pages/Automarcador"));
const GestionablesAsesores = lazy(() => import("./pages/GestionablesAsesores"));
const BolsaLeads = lazy(() => import("./pages/BolsaLeads"));
const BolsaLeadsCostos = lazy(() => import("./pages/BolsaLeadsCostos"));
const BolsaLeadsAnalisis = lazy(() => import("./pages/BolsaLeadsAnalisis"));
const IndicadoresSemillero = lazy(() => import('./pages/IndicadoresSemilleroNovo'));
const IndicadoresVentaenlinea = lazy(() => import('./pages/IndicadoresVentaenlinea'));
const VistaAsesorSemillero = lazy(() => import('./pages/VistaAsesorSemillero'));
const SeguimientoSemillero = lazy(() => import('./pages/SeguimientoSemillero'));
const VidikaEmbed          = lazy(() => import("./pages/VidikaEmbed"));
const BroadcastNovonet     = lazy(() => import("./pages/BroadcastNovonet"));
const BroadcastVelsa       = lazy(() => import("./pages/BroadcastVelsa"));
const BitrixLive           = lazy(() => import("./pages/BitrixLive"));
const Inventario           = lazy(() => import("./pages/Inventario"));
const InventarioActivos    = lazy(() => import("./pages/InventarioActivos"));
const SaludSistema         = lazy(() => import("./pages/SaludSistema"));
const ReporteGerencial     = lazy(() => import("./pages/ReporteGerencial"));
const Tareas               = lazy(() => import("./pages/Tareas"));
const ArchivosCompartidos  = lazy(() => import("./pages/Hojas"));
const CarpetaCompartida    = lazy(() => import("./pages/CarpetaCompartida"));
const BotVendedor          = lazy(() => import("./pages/BotVendedor"));
const BotAtc               = lazy(() => import("./pages/BotAtc"));
const AuditoriaBots        = lazy(() => import("./pages/AuditoriaBots"));
const ChatInterno          = lazy(() => import("./pages/Chat"));
const Evaluaciones         = lazy(() => import("./pages/Evaluaciones"));
const Forecast             = lazy(() => import("./pages/Forecast"));
const NuevaVenta           = lazy(() => import("./pages/NuevaVenta"));
const CatalogoPlanes       = lazy(() => import("./pages/CatalogoPlanes"));
const CargaMetasComerciales = lazy(() => import("./pages/CargaMetasComerciales"));
const MisVentasPendientes  = lazy(() => import("./pages/MisVentasPendientes"));
const MisNegociaciones     = lazy(() => import("./pages/MisNegociaciones"));
const VistaBackoffice      = lazy(() => import("./pages/VistaBackoffice"));
const ControlAsistencia    = lazy(() => import("./pages/ControlAsistencia"));
const ConfiguracionAsistencia = lazy(() => import("./pages/ConfiguracionAsistencia"));
const ConfiguracionAtc     = lazy(() => import("./pages/ConfiguracionAtc"));
const RedesWinTracker      = lazy(() => import("./pages/RedesWinTracker"));
const RedesAgencia         = lazy(() => import("./pages/RedesAgencia"));
// ── Módulo WhatsApp ──────────────────────────────────────────────────────────
const WaLineas             = lazy(() => import("./pages/WaLineas"));
const WaLineasDashboard    = lazy(() => import("./pages/WaLineasDashboard"));
const WaCampanas           = lazy(() => import("./pages/WaCampanas"));
const WaChatbots           = lazy(() => import("./pages/WaChatbots"));
const WaContactos          = lazy(() => import("./pages/WaContactos"));
const WaPlantillasInbox    = lazy(() => import("./pages/WaPlantillasInbox"));
const WaInbox              = lazy(() => import("./pages/WaInbox"));
const WaRespaldos          = lazy(() => import("./pages/WaRespaldos"));
const WaPresentacion       = lazy(() => import("./pages/WaPresentacion"));
const WaMiTablero          = lazy(() => import("./pages/WaMiTablero"));
const NumerosBloqueados    = lazy(() => import("./pages/NumerosBloqueados"));
const UsoHerramientas      = lazy(() => import("./pages/UsoHerramientas"));
const LlamadasWhatsApp     = lazy(() => import("./pages/LlamadasWhatsApp"));
const ReporteAperturaChats = lazy(() => import("./pages/ReporteAperturaChats"));
const AsistenteERP         = lazy(() => import("./pages/AsistenteERP"));
const ReporteDetalle       = lazy(() => import("./pages/ReporteDetalle"));
const BotAuditor           = lazy(() => import("./pages/BotAuditor"));
const Contactabilidad      = lazy(() => import("./pages/Contactabilidad"));
const NexoIa               = lazy(() => import("./pages/NexoIa"));
const TalentoHumano        = lazy(() => import("./pages/TalentoHumano"));
const Comisiones           = lazy(() => import("./pages/Comisiones"));
const RolPagos             = lazy(() => import("./pages/RolPagos"));
const BilleteraDigital     = lazy(() => import("./pages/BilleteraDigital"));
const ForecastFinanciero   = lazy(() => import("./pages/ForecastFinanciero"));
// Embed SSO para Bitrix (pestaña "WABOT" en el Deal): sin sidebar, solo el Inbox
const EmbedInbox           = lazy(() => import("./pages/EmbedInbox"));

// Cargador global mientras se descarga el chunk de cualquier módulo.
const PageLoader = () => <LogoLoader fullScreen text="Cargando módulo…" />;

const ProtectedRoute = ({ children }) => {
  const token = localStorage.getItem("token");
  if (!token) return <Navigate to="/login" replace />;
  return children;
};

// Usuarios con acceso total a WABOT (como administrador solo en esos módulos).
const esWabotTotal = (u) => ["jasimbana"].includes(String(u?.usuario || u?.username || "").trim().toLowerCase());
const AdminOnlyRoute = ({ children, wabot = false }) => {
  const token = localStorage.getItem("token");
  let userProfile = null;

  try {
    userProfile = JSON.parse(localStorage.getItem("userProfile") || "null");
  } catch (_) {
    userProfile = null;
  }

  if (!token) return <Navigate to="/login" replace />;
  if (!userProfile || ((userProfile.perfil || "").toUpperCase() !== "ADMINISTRADOR" && !(wabot && esWabotTotal(userProfile)))) {
    return <Navigate to="/" replace />;
  }
  return children;
};

// RolesAllowedRoute: allow access to a list of uppercase perfil values (e.g. ["ADMINISTRADOR","GERENCIA"]).
const RolesAllowedRoute = ({ children, allowed = [], wabot = false }) => {
  const token = localStorage.getItem("token");
  if (!token) return <Navigate to="/login" replace />;
  let userProfile = null;
  try {
    userProfile = JSON.parse(localStorage.getItem("userProfile") || "null");
  } catch (_) { userProfile = null; }
  const perfil = (userProfile?.perfil || "").toUpperCase();
  if (!allowed.includes(perfil) && !(wabot && esWabotTotal(userProfile))) return <Navigate to="/" replace />;
  return children;
};

const AutomarcadorRoute = ({ children }) => {
  const token = localStorage.getItem('token');
  if (!token) return <Navigate to="/login" replace />;
  let perfil = '';
  try { perfil = JSON.parse(localStorage.getItem('userProfile') || '{}').perfil || ''; } catch (_) { /* sesión inválida */ }
  return puedeAccederAutomarcador(perfil) ? children : <Navigate to="/" replace />;
};

const AdministracionRoute = ({ children }) => {
  const token = localStorage.getItem("token");
  if (!token) return <Navigate to="/login" replace />;
  let userProfile = null;
  try { userProfile = JSON.parse(localStorage.getItem("userProfile") || "null"); } catch (_) { userProfile = null; }
  if (!puedeAccederAdministracion(userProfile?.perfil)) return <Navigate to="/" replace />;
  return children;
};

const HorariosRoute = ({ children }) => {
  const token = localStorage.getItem("token");
  if (!token) return <Navigate to="/login" replace />;
  let perfil = "";
  try { perfil = String(JSON.parse(localStorage.getItem("userProfile") || "{}").perfil || "").toUpperCase(); } catch (_) { /* sesión inválida */ }
  let login = "";
  try { const sesion = JSON.parse(localStorage.getItem("userProfile") || "{}"); login = sesion.usuario || sesion.username || ""; } catch (_) { /* sesión inválida */ }
  const permitido = puedeAccederHorarios(perfil, login);
  return permitido ? children : <Navigate to="/" replace />;
};

const ComisionesRoute = ({ children }) => {
  const token = localStorage.getItem("token");
  let userProfile = null;
  try { userProfile = JSON.parse(localStorage.getItem("userProfile") || "null"); } catch (_) { userProfile = null; }
  if (!token) return <Navigate to="/login" replace />;
  if (!puedeAccederComisiones(userProfile?.perfil)) return <Navigate to="/" replace />;
  return children;
};

const BilleteraRoute = ({ children }) => {
  const token = localStorage.getItem("token");
  let userProfile = null;
  try { userProfile = JSON.parse(localStorage.getItem("userProfile") || "null"); } catch (_) { userProfile = null; }
  if (!token) return <Navigate to="/login" replace />;
  if (!puedeAccederBilletera(userProfile?.perfil)) return <Navigate to="/" replace />;
  return children;
};

const GestionablesRoute = ({ children, empresa }) => {
  if (!puedeAccederGestionables(empresa)) return <Navigate to="/" replace />;
  return children;
};

// Botones flotantes (soporte WhatsApp, chat interno, tareas): se ocultan en
// las rutas /embed/* -- son el iframe "WABOT Inbox" dentro de Bitrix, y ahí
// no pintan botones internos del ERP encima del chat del cliente.
const FloatingWidgets = () => {
  const location = useLocation();
  if (location.pathname.startsWith("/embed/")) return null;
  try {
    const perfil = (JSON.parse(localStorage.getItem("userProfile") || "{}").perfil || "").trim().toUpperCase();
    if (['ANALISTA', 'CONTABILIDAD'].includes(perfil)) return null;
  } catch (_) { /* una sesión inválida será atendida por ProtectedRoute */ }
  return (
    <>
      {/* Botón flotante de soporte por WhatsApp — visible en todas las rutas excepto embeds */}
      <WhatsAppSupportButton />
      {/* Botones flotantes de Chat interno y Tareas asignadas — solo con sesión activa */}
      <ChatTareasFloatingButtons />
    </>
  );
};

export default function App() {
  return (
    <BrowserRouter>
      <GlobalModuleLoader />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/login" element={<Login />} />

          <Route path="/" element={<ProtectedRoute><DashboardLayout /></ProtectedRoute>}>
            <Route index element={<HomeModules />} />

            {/* SUB-MÓDULOS */}
            <Route path="indicadores"               element={<Indicadores />} />
            <Route path="indicadores-velsa"         element={<IndicadoresVelsa />} />
            <Route path="comparativa-supervisores"  element={<ComparativaSupervisores />} />
            <Route path="ventas"                    element={<Ventas />} />
            <Route path="rrhh"                      element={<TalentoHumano />} />
            <Route path="horarios"                  element={<HorariosRoute><Horarios /></HorariosRoute>} />
            <Route path="llamadas-whatsapp"         element={<LlamadasWhatsappCampanas />} />
            <Route path="piloto-llamadas"           element={<AdminOnlyRoute><PilotoLlamadas /></AdminOnlyRoute>} />
            <Route path="billetera"                 element={<BilleteraRoute><BilleteraDigital /></BilleteraRoute>} />
            <Route path="comisiones"                element={<ComisionesRoute><Comisiones /></ComisionesRoute>} />
            <Route path="rol-pagos"                 element={<AdministracionRoute><RolPagos /></AdministracionRoute>} />
            <Route path="forecast-novonet"          element={<AdministracionRoute><ForecastFinanciero empresa="novonet" /></AdministracionRoute>} />
            <Route path="forecast-velsa"            element={<AdministracionRoute><ForecastFinanciero empresa="velsa" /></AdministracionRoute>} />
            <Route path="seguimiento-ventas"        element={<Seguimientoventas />} />
            <Route path="redes"                     element={<Redes />} />
            <Route path="redes-velsa"               element={<RedesVelsa />} />
            <Route path="redes-wintracker"          element={<RedesWinTracker />} />
            <Route path="redes-agencia"             element={<RedesAgencia />} />
            <Route path="vista-asesor"              element={<VistaAsesor />} />
            <Route path="vista-asesor-velsa"        element={<VistaAsesorVelsa />} />
            <Route path="seguimiento-velsa"         element={<Seguimientovelsa />} />

            <Route path="resumen-novonet"            element={<ResumenNovonet />} />
            <Route path="resumen-velsa"              element={<ResumenVelsa />} />
            <Route path="jot-formulario"             element={<JotFormulario />} />

            {/* Rutas sin ítem en el menú lateral */}
            <Route path="notificaciones"            element={<Notificaciones />} />
            <Route path="broadcast"                 element={<BroadcastPanel />} />
            <Route path="appsheet"                  element={<AppSheetModule />} />
            <Route path="guia-comercial"            element={<AdminOnlyRoute><Guiaplanesmarzo /></AdminOnlyRoute>} />
            <Route path="guia-planes"               element={<AdminOnlyRoute><Guiaplanesmarzo /></AdminOnlyRoute>} />
            <Route path="cobertura"                element={<CoverageChecker />} />
            <Route path="llamadas" element={<Llamadas />} />
            <Route path="automarcador"             element={<AutomarcadorRoute><Automarcador /></AutomarcadorRoute>} />
            <Route path="gestionables-asesores" element={<GestionablesRoute empresa="NOVONET"><GestionablesAsesores key="novonet" /></GestionablesRoute>} />
            <Route path="gestionables-velsa" element={<GestionablesRoute empresa="VELSA"><GestionablesAsesores key="velsa" empresa="velsa" /></GestionablesRoute>} />
            <Route path="gestionables-semillero" element={<GestionablesRoute empresa="SEMILLERO"><GestionablesAsesores key="semillero" empresa="semillero" /></GestionablesRoute>} />
            <Route path="bolsa-leads" element={puedeAccederBolsaLeads() ? <BolsaLeads /> : <Navigate to="/" replace />} />
            <Route path="bolsa-leads/costos" element={puedeAccederBolsaLeads() ? <BolsaLeadsCostos /> : <Navigate to="/" replace />} />
            <Route path="bolsa-leads/analisis" element={puedeAccederBolsaLeads() ? <BolsaLeadsAnalisis /> : <Navigate to="/" replace />} />
            <Route path="indicadores-semillero" element={<IndicadoresSemillero />} />
            <Route path="indicadores-ventaenlinea" element={<IndicadoresVentaenlinea />} />
            <Route path="vista-asesor-semillero" element={<VistaAsesorSemillero />} />
            <Route path="seguimiento-semillero" element={<SeguimientoSemillero />} />
            <Route path="vidika"                   element={<VidikaEmbed />} />
            <Route path="broadcast-novonet"        element={<BroadcastNovonet />} />
            <Route path="broadcast-velsa"          element={<BroadcastVelsa />} />
            <Route path="bitrix-live"              element={<BitrixLive />} />
            <Route path="inventario"               element={<Inventario />} />
            <Route path="inventario-activos"       element={<InventarioActivos />} />
            {/* Mapa de salud: que tuberia de datos esta viva y cual se congelo */}
            <Route path="salud"                    element={<SaludSistema />} />
            {/* Reporte Gerencial: salud comercial de ambas empresas en una pantalla */}
            <Route path="reporte-gerencial"        element={<ReporteGerencial />} />
            <Route path="tareas"                   element={<Tareas />} />
            <Route path="soporte"                  element={<Soporte />} />
            <Route path="archivos-compartidos"     element={<ArchivosCompartidos />} />
            <Route path="carpeta-compartida"       element={<CarpetaCompartida />} />
            <Route path="bot-vendedor"             element={<BotVendedor />} />
            <Route path="bot-atc"                  element={<BotAtc />} />
            <Route path="auditoria-bots"           element={<AuditoriaBots />} />
            <Route path="chat"                     element={<ChatInterno />} />
            <Route path="evaluaciones"             element={<Evaluaciones />} />
            <Route path="forecast"                 element={<Forecast />} />
            <Route path="nueva-venta"              element={<NuevaVenta />} />
            <Route path="catalogo-planes"          element={<CatalogoPlanes />} />
            <Route path="carga-metas"              element={<CargaMetasComerciales />} />
            <Route path="mis-ventas-pendientes"    element={<MisVentasPendientes />} />
            <Route path="mis-negociaciones"        element={<AdminOnlyRoute><MisNegociaciones /></AdminOnlyRoute>} />
            <Route path="vista-backoffice"         element={<RolesAllowedRoute allowed={["ADMINISTRADOR","ATC"]}><VistaBackoffice /></RolesAllowedRoute>} />
            <Route path="conexiones"              element={<ControlAsistencia />} />
            <Route path="configuracion-asistencia" element={<AdminOnlyRoute><ConfiguracionAsistencia /></AdminOnlyRoute>} />
            {/* Rutas anteriores de NOVONET ACCESS: redirigen a /conexiones */}
            <Route path="control-asistencia"      element={<Navigate to="/conexiones" replace />} />
            <Route path="control-conexion"        element={<Navigate to="/conexiones" replace />} />
            <Route path="configuracion-atc"       element={<RolesAllowedRoute allowed={["ADMINISTRADOR"]}><ConfiguracionAtc /></RolesAllowedRoute>} />
            <Route path="bot-auditor"              element={<BotAuditor />} />
            <Route path="bot-auditor/contactabilidad" element={<Contactabilidad />} />
            <Route path="nexo-ia"                    element={<NexoIa />} />

            {/* ── Módulo WhatsApp ──────────────────────────────── */}
            <Route path="whatsapp/mi-tablero"       element={<WaMiTablero />} />
            <Route path="whatsapp/numeros-bloqueados" element={<NumerosBloqueados />} />
            <Route path="whatsapp/lineas"           element={<WaLineas />} />
            <Route path="whatsapp/control-lineas"   element={<WaLineasDashboard />} />
            <Route path="whatsapp/campanas"         element={<WaCampanas />} />
            <Route path="whatsapp/chatbots"         element={<WaChatbots />} />
            <Route path="whatsapp/contactos"        element={<WaContactos />} />
            <Route path="whatsapp/plantillas"       element={<RolesAllowedRoute wabot allowed={["ADMINISTRADOR", "SUPERVISOR", "GERENCIA", "GERENTE", "DATOS"]}><WaPlantillasInbox /></RolesAllowedRoute>} />
            <Route path="whatsapp/inbox"            element={<WaInbox />} />
            <Route path="whatsapp/respaldos"        element={<AdminOnlyRoute wabot><WaRespaldos /></AdminOnlyRoute>} />
            <Route path="whatsapp/presentacion"      element={<WaPresentacion />} />
            <Route path="whatsapp/uso"               element={<RolesAllowedRoute wabot allowed={["ADMINISTRADOR", "SUPERVISOR", "GERENCIA", "GERENTE", "DATOS", "ANALISTA", "COORDINADOR"]}><UsoHerramientas /></RolesAllowedRoute>} />
            <Route path="whatsapp/llamadas"         element={<AdminOnlyRoute wabot><LlamadasWhatsApp /></AdminOnlyRoute>} />
            <Route path="whatsapp/apertura-chats"   element={<AdminOnlyRoute wabot><ReporteAperturaChats /></AdminOnlyRoute>} />
            <Route path="asistente"                 element={<AsistenteERP />} />
            <Route path="reporte-detalle-novonet"   element={<ReporteDetalle empresa="novonet" />} />
            <Route path="reporte-detalle-velsa"     element={<ReporteDetalle empresa="velsa" />} />
            <Route path="reporte-detalle-semillero" element={<ReporteDetalle empresa="semillero" />} />
            <Route path="reporte-detalle-ventaenlinea" element={<ReporteDetalle empresa="ventaenlinea" />} />
          </Route>

          <Route path="tv" element={<TVMode />} />

          {/* Embed SSO para Bitrix: réplica de Wazzup, solo el módulo Inbox,
              sin DashboardLayout (sin sidebar). Se autentica sola con el
              código de un solo uso que manda placementInbox. */}
          <Route path="embed/inbox" element={<EmbedInbox />} />

          <Route path="*" element={<Navigate to="/login" />} />
      </Routes>
      </Suspense>

      <FloatingWidgets />
      <AlertaNavidad />
      {/* <HalloweenGhost /> */}
    </BrowserRouter>
  );
}
