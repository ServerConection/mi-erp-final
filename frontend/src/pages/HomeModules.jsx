import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { jwtDecode } from 'jwt-decode';
import { puedeAccederGestionables, puedeAccederBolsaLeads } from '../utils/accesoGestionables';
import { rutaPermitidaAnalista } from '../utils/accesoAnalista';
import { puedeAccederAutomarcador } from '../utils/accesoAutomarcador';
import { puedeAccederHorarios } from '../utils/accesoAdministracion';
import { useAccesoTareas } from '../hooks/useTareas';
import {
  BarChart3, TrendingUp, Users, Clock, CreditCard, Coins, CheckCircle2,
  Flag, UserCircle2, Flame, Bell, Radio, ClipboardList, PieChart,
  MapPin, PhoneCall, Boxes, Target, Search, ArrowRight, LayoutGrid, ShieldCheck,
  CheckSquare, FileSpreadsheet, LifeBuoy, FolderOpen, MessageCircle, GraduationCap, Laptop,
  Activity, Bot, PhoneOff,
  Headset,
} from "lucide-react";

// Función para obtener el rol y nombre del usuario desde el token
const getUserInfo = () => {
  try {
    const token = localStorage.getItem('token');
    if (!token) return { rol: null, nombre: null };
    const decoded = jwtDecode(token);
    return {
      rol: decoded.perfil || decoded.rol || null,
      nombre: decoded.nombre || decoded.usuario || null,
      usuario: decoded.usuario || decoded.username || null,
    };
  } catch (error) {
    console.error('Error decodificando token:', error);
    return { rol: null, nombre: null };
  }
};

// Estilo corporativo único: icono blanco sobre azul marino (mismo tono del encabezado).
// Reemplaza los acentos de color por módulo/categoría (2026-12-17).
// El campo `accent` de cada módulo se conserva en los datos, pero ya no se usa para pintar.
const CORPORATIVO = {
  // Azul más claro que el encabezado para que los iconos no se pierdan con él (2026-12-17).
  // #6F8BC4 (cercano a #7E99CC) mantiene contraste ≥ 3:1 con el icono blanco.
  iconBox: "bg-[#6F8BC4] text-white border border-[#5F7BB5] shadow-sm",
  chip:    "bg-slate-100 text-[#13295a] border-slate-200",
  glow:    "hover:shadow-[0_12px_32px_-8px_rgba(15,33,71,0.30)]",
};

const CATEGORIES = {
  analitica:  { label: "Analítica & Reportes", accent: "azul" },
  ventas:     { label: "Ventas & Seguimiento", accent: "verde" },
  botsIa:     { label: "Bots e IA", accent: "morado" },
  equipo:     { label: "Equipo & Operación", accent: "morado" },
  comunicacion: { label: "Comunicación & TV", accent: "rosa" },
  herramientas: { label: "Herramientas", accent: "cian" },
};

export default function HomeModules() {
  const navigate = useNavigate();
  const { rol: userRol, nombre, usuario } = getUserInfo();
  const rolParaPermisos = userRol === 'DATOS' ? 'GERENCIA' : userRol;
  const [query, setQuery] = useState("");
  const { tieneAcceso: accesoTareas } = useAccesoTareas();

  const modules = useMemo(() => [
    { title: 'Llamadas', path: '/llamadas', icon: PhoneCall, accent: 'cian', cat: 'analitica', desc: 'Reporte 360 de Netlife y Ecuanet: respuesta, horarios, agentes y exportación Excel.', llamadas: true },
    { title: "Indicadores", path: "/indicadores", icon: BarChart3, accent: "azul", cat: "analitica",
      desc: "Dashboard principal, KPIs y métricas clave en tiempo real." },
    { title: "Indicadores Velsa", path: "/indicadores-velsa", icon: BarChart3, accent: "naranja", cat: "analitica",
      desc: "Dashboard principal, KPIs y métricas clave en tiempo real." },
    { title: "Comparativa Supervisores", path: "/comparativa-supervisores", icon: TrendingUp, accent: "azul", cat: "analitica",
      desc: "Análisis detallado: casos asignados vs gestionables, ingresos JOT, activas y eficiencia por supervisor.",
      rolesPermitidos: ['SUPERVISOR', 'ANALISTA', 'GERENCIA', 'ADMINISTRADOR'] },
    // Resumen NOVONET / VELSA retirados de la portada a pedido de gerencia
    // (2026-09-06). Las rutas siguen vivas; solo se quitó la tarjeta.
    { title: "Reportería Vidika", path: "/vidika", icon: BarChart3, accent: "cian", cat: "analitica",
      desc: "Panel de reportería en tiempo real. Sesión automática integrada con el ERP.",
      rolesPermitidos: ['ANALISTA', 'COORDINADOR', 'ADMINISTRADOR', 'GERENCIA'] },
    { title: "Forecast Campañas", path: "/forecast", icon: Target, accent: "morado", cat: "analitica",
      desc: "Seguimiento de objetivos vs. real por campaña: inversión, CPL, leads, ratios y reporte de ejecutivos.",
      rolesPermitidos: ['ANALISTA', 'GERENCIA', 'ADMINISTRADOR', 'COORDINADOR'] },
    { title: "BotAuditor", path: "/bot-auditor", icon: ShieldCheck, accent: "rosa", cat: "botsIa",
      desc: "Auditorías automáticas (IA) de conversaciones WhatsApp por lead en etapa ATC, NOVONET y VELSA.",
      rolesPermitidos: ['CONSULTOR', 'SUPERVISOR', 'ANALISTA', 'GERENCIA', 'ADMINISTRADOR', 'COORDINADOR'] },
    { title: "Contactabilidad", path: "/bot-auditor/contactabilidad", icon: PhoneCall, accent: "azul", cat: "botsIa",
      desc: "Mensajes de cliente y asesor, tiempos de respuesta, pendientes, orígenes y etapas.",
      rolesPermitidos: ['CONSULTOR', 'SUPERVISOR', 'ANALISTA', 'GERENCIA', 'ADMINISTRADOR', 'COORDINADOR'] },
    { title: "NEXO IA", path: "/nexo-ia", icon: MessageCircle, accent: "verde", cat: "botsIa",
      desc: "Copiloto comercial que analiza conversaciones y prepara respuestas y seguimientos." },

    { title: "Ventas CRM", path: "/ventas", icon: TrendingUp, accent: "verde", cat: "ventas",
      desc: "Pipeline comercial, seguimiento de leads y cierre de negocios." },
    { title: "Seguimiento Ventas", path: "/seguimiento-ventas", icon: CheckCircle2, accent: "ambar", cat: "ventas",
      desc: "Seguimiento y control de ventas por asesor." },
    { title: "Seguimiento Velsa", path: "/seguimiento-velsa", icon: Flame, accent: "naranja", cat: "ventas",
      desc: "Ranking de ventas Velsa por asesor y supervisor." },
    { title: "Vista Asesor", path: "/vista-asesor", icon: UserCircle2, accent: "azul", cat: "ventas",
      desc: "Tablero personal de ventas: leads, ingresos CRM, Jotform y activas." },
    { title: "Vista Asesor Velsa", path: "/vista-asesor-velsa", icon: UserCircle2, accent: "naranja", cat: "ventas",
      desc: "Tablero personal de ventas Velsa: leads, ingresos CRM, Jotform y activas." },
    { title: "Guía de Planes", path: "/guia-planes", icon: ClipboardList, accent: "morado", cat: "ventas",
      desc: "Consulta y compara todos los planes Netlife por segmento y forma de pago. Se actualiza sola cada mes." },
    { title: "Cobertura", path: "/cobertura", icon: MapPin, accent: "cian", cat: "ventas",
      desc: "Verifica si una dirección tiene cobertura de internet. Soporta enlaces de WhatsApp y Google Maps." },
    { title: "Uso y Cobertura", path: "/whatsapp/uso", icon: Activity, accent: "azul", cat: "analitica",
      desc: "Uso diario de Wabot y cumplimiento de consultas de cobertura por gestionable.",
      rolesPermitidos: ['ADMINISTRADOR', 'SUPERVISOR', 'ANALISTA', 'GERENCIA', 'GERENTE', 'COORDINADOR'] },

    // El acceso NO depende del perfil sino de tener área y cargo asignados
    // (los asesores comerciales no los tienen). Se consulta al backend.
    { title: "Soporte Desarrollo", path: "/soporte", icon: LifeBuoy, accent: "rosa", cat: "equipo",
      desc: "Reporta una falla (WABOT, indicadores…), pide creación o eliminación de usuarios y sigue la atención." },
    { title: "Tareas y Acuerdos", path: "/tareas", icon: CheckSquare, accent: "verde", cat: "equipo",
      desc: "Registra tareas y acuerdos, define responsable y fecha de entrega, y sigue el cumplimiento por área.",
      requiereTareas: true },
    { title: "Archivos Compartidos", path: "/archivos-compartidos", icon: FileSpreadsheet, accent: "azul", cat: "equipo",
      desc: "Planillas colaborativas tipo hoja de cálculo: comparte con quien elijas, edición en tiempo real y exporta a Excel." },
    { title: "Bot Vendedor IA", path: "/bot-vendedor", icon: Bot, accent: "verde", cat: "botsIa",
      desc: "Configura el bot vendedor de WhatsApp: prompt, reglas, guía comercial y chat de prueba.",
      rolesPermitidos: ['ADMINISTRADOR'] },
    { title: "Auditoría de Bots", path: "/auditoria-bots", icon: ShieldCheck, accent: "ambar", cat: "botsIa",
      desc: "Revisa y califica los chats del Bot ATC y del Bot Vendedor para mejorarlos.",
      rolesPermitidos: ['ADMINISTRADOR', 'ANALISTA'] },
    { title: "Bot ATC", path: "/bot-atc", icon: Headset, accent: "ambar", cat: "botsIa",
      desc: "Piloto: en chats nuevos separa ventas de servicio al cliente y mueve los de ATC a su etapa en Bitrix.",
      rolesPermitidos: ['ADMINISTRADOR'] },
    { title: "Carpeta Compartida", path: "/carpeta-compartida", icon: FolderOpen, accent: "azul", cat: "equipo",
      desc: "Manuales y documentos del ERP: todos pueden verlos y descargarlos." },
    { title: "Evaluaciones", path: "/evaluaciones", icon: GraduationCap, accent: "verde", cat: "equipo",
      desc: "Capacitación y evaluación por módulo: preguntas de opción múltiple, calificación automática y certificado por correo." },
    { title: "Recursos Humanos", path: "/rrhh", icon: Users, accent: "morado", cat: "equipo",
      desc: "Gestión de talento, vacaciones y expedientes del personal." },
    { title: "Control Horarios", path: "/horarios", icon: Clock, accent: "ambar", cat: "equipo",
      desc: "Registro de asistencia, turnos rotativos y puntualidad.",
      accessCheck: (perfil, usuario) => puedeAccederHorarios(perfil, usuario) },
    { title: "Billetera Digital", path: "/billetera", icon: CreditCard, accent: "cian", cat: "equipo",
      desc: "Gestión de saldos, pagos corporativos y transferencias.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA', 'GERENTE', 'CONTABILIDAD'] },
    { title: "Comisiones", path: "/comisiones", icon: Coins, accent: "ambar", cat: "equipo",
      desc: "Cálculo automatizado de incentivos y bonos por desempeño.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA', 'GERENTE', 'ANALISTA', 'CONTABILIDAD'] },
    { title: "Rol de Pagos", path: "/rol-pagos", icon: FileSpreadsheet, accent: "ambar", cat: "equipo",
      desc: "Rol de comisiones por asesor: ingresos, descuentos y valor a pagar del mes.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA', 'GERENTE'] },
    { title: "Inventario de Activos TI", path: "/inventario-activos", icon: Laptop, accent: "azul", cat: "equipo",
      desc: "Registra y actualiza computadores, pantallas, televisores e impresoras de la empresa." },
    { title: "Inventario", path: "/inventario", icon: Boxes, accent: "morado", cat: "equipo",
      desc: "Gestión de equipos, materiales y planos. Control de stock, movimientos y alertas de mínimos.",
      rolesPermitidos: ['ADMINISTRADOR'] },
    // Reactivado (Redes, 2026-08-19). Había quedado oculto por decisión de
    // gerencia (2026-08).
    { title: "Redes", path: "/redes", icon: Flag, accent: "ambar", cat: "equipo",
      desc: "Monitoreo y gestión de redes NOVONET.",
      rolesPermitidos: ['CONSULTOR', 'ANALISTA', 'GERENCIA', 'ADMINISTRADOR'] },
    // Redes VELSA no existía en este catálogo (solo en el menú lateral).
    // Agregado junto con la reactivación de arriba (Redes, 2026-08-19).
    { title: "Redes VELSA", path: "/redes-velsa", icon: Flag, accent: "naranja", cat: "equipo",
      desc: "Monitoreo y gestión de redes VELSA — orígenes, agencias e inversión.",
      rolesPermitidos: ['CONSULTOR', 'ANALISTA', 'GERENCIA', 'ADMINISTRADOR'] },
    { title: "Reparto de Gestionables", path: "/gestionables-asesores", icon: ClipboardList, accent: "azul", cat: "equipo",
      desc: "Reparto automático de leads por turnos: encender/apagar, quién está en línea, reporte por hora y cuotas diarias.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA', 'SUPERVISOR'] },
    { title: "Reparto de Gestionables Velsa", path: "/gestionables-velsa", icon: ClipboardList, accent: "rosa", cat: "equipo",
      desc: "El mismo reparto automático por turnos, para los asesores de VELSA: cupos, % ATC, estación y reporte por hora.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA', 'SUPERVISOR'] },
    { title: "Bolsa Leads", path: "/bolsa-leads", icon: ClipboardList, accent: "azul", cat: "equipo",
      desc: "Reparte la pauta entre NOVONET, VELSA y SEMILLERO por ciclos (ej. 7/4/1), con encendido/apagado y reporte de entregas.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA'] },
    { title: "Costos Bolsa Leads", path: "/bolsa-leads/costos", icon: Coins, accent: "naranja", cat: "equipo",
      desc: "Reporte gerencial del piloto: cuánto costó la pauta a NOVONET, VELSA y SEMILLERO, ventas, costo por venta y detalle por lead.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA'] },
    { title: "Análisis Bolsa Leads", path: "/bolsa-leads/analisis", icon: Search, accent: "morado", cat: "equipo",
      desc: "Análisis profundo del piloto: embudo por empresa, desempeño por asesor, por hora y día, y antes vs piloto.",
      rolesPermitidos: ['ADMINISTRADOR', 'GERENCIA'] },
    { title: "Automarcador", path: "/automarcador", icon: PhoneCall, accent: "rosa", cat: "equipo",
      desc: "Sistema de llamadas automáticas. Gestiona campañas y marcaciones desde el panel central.",
      accessCheck: (perfil) => puedeAccederAutomarcador(perfil) },

    { title: "Chat Interno", path: "/chat", icon: MessageCircle, accent: "azul", cat: "comunicacion",
      desc: "Mensajería directa y grupos con tu equipo, en tiempo real." },
    { title: "Notificaciones", path: "/notificaciones", icon: Bell, accent: "verde", cat: "comunicacion",
      desc: "Centro de alertas: WhatsApp, correo y ERP. Escanea QR y ve el historial." },
    { title: "Broadcast TV", path: "/broadcast", icon: Radio, accent: "rosa", cat: "comunicacion",
      desc: "Envía mensajes, alertas y rankings en tiempo real a todas las pantallas." },
    { title: "Broadcast NOVONET", path: "/broadcast-novonet", icon: Radio, accent: "azul", cat: "comunicacion",
      desc: "Proyecta mensajes, alertas y logros en las pantallas del equipo NOVONET. Soporta audio.",
      rolesPermitidos: ['ANALISTA', 'COORDINADOR', 'ADMINISTRADOR'] },
    { title: "Broadcast VELSA", path: "/broadcast-velsa", icon: Radio, accent: "naranja", cat: "comunicacion",
      desc: "Proyecta mensajes, alertas y logros en las pantallas del equipo VELSA. Soporta audio.",
      rolesPermitidos: ['ANALISTA', 'COORDINADOR', 'ADMINISTRADOR'] },
    { title: "Números Bloqueados", path: "/whatsapp/numeros-bloqueados", icon: PhoneOff, accent: "rosa", cat: "comunicacion",
      desc: "Líneas de WaBot bloqueadas por WhatsApp: total, horas de mayor bloqueo y detalle por asesor.",
      accessCheck: (perfil) => perfil !== 'CONSULTOR' },
  ], []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();

    // Special-case: users with perfil 'TV' should only see the Vista Asesor tile matching their company
    try {
      const up = JSON.parse(localStorage.getItem('userProfile') || '{}');
      const perfil = (up.perfil || '').toUpperCase();
      const empresa = (up.empresa || '').toUpperCase();
      if (perfil === 'TV') {
        if (empresa === 'NOVONET') return modules.filter(m => ['/indicadores', '/vista-asesor', '/llamadas', '/inventario-activos', '/evaluaciones', '/soporte', '/carpeta-compartida'].includes(m.path));
        if (empresa === 'VELSA') return modules.filter(m => ['/indicadores-velsa', '/vista-asesor-velsa', '/llamadas', '/inventario-activos', '/evaluaciones', '/soporte', '/carpeta-compartida'].includes(m.path));
        return modules.filter(m => ['/llamadas', '/inventario-activos', '/evaluaciones', '/soporte', '/carpeta-compartida'].includes(m.path));
      }
      if (perfil === 'CONTABILIDAD') {
        return modules.filter(m => ['/billetera', '/comisiones'].includes(m.path))
          .filter(m => !q || (m.title + ' ' + m.desc).toLowerCase().includes(q));
      }
      if (perfil === 'CAPACITACION_DE') {
        return modules.filter(m => ['/indicadores', '/indicadores-velsa', '/evaluaciones', '/chat', '/soporte', '/tareas'].includes(m.path))
          .filter(m => !q || (m.title + ' ' + m.desc).toLowerCase().includes(q));
      }
    } catch (e) {
      // ignore parse errors and fall back to normal filtering
    }

    return modules.filter(mod => {
      // Inventario de Activos TI es transversal: basta con tener sesion activa.
      if (mod.path === '/inventario-activos') {
        return !q || (mod.title + ' ' + mod.desc).toLowerCase().includes(q);
      }
      // Evaluaciones, Soporte y Carpeta Compartida son transversales: cualquier perfil autenticado.
      if (mod.path === '/evaluaciones' || mod.path === '/soporte' || mod.path === '/carpeta-compartida') {
        return !q || (mod.title + ' ' + mod.desc).toLowerCase().includes(q);
      }
      if (rolParaPermisos === 'ANALISTA' && !rutaPermitidaAnalista(mod.path, usuario)) return false;
      if (mod.llamadas) return !!userRol && !['ASESOR', 'USUARIO'].includes(String(userRol).trim().toUpperCase()) && (!q || (mod.title + ' ' + mod.desc).toLowerCase().includes(q));
      // Módulo de Tareas: el acceso lo decide el área/cargo en la BD, no el perfil.
      // Mientras se resuelve la consulta no se muestra, para evitar parpadeo.
      if (mod.requiereTareas) {
        if (!accesoTareas) return false;
      } else {
        const allowed = mod.accessCheck
          ? mod.accessCheck(rolParaPermisos, usuario)
          : rolParaPermisos === 'CONSULTOR'
            ? mod.rolesPermitidos?.includes('CONSULTOR')
            : (!mod.rolesPermitidos || mod.rolesPermitidos.includes(rolParaPermisos));
        const empresaGestionables = mod.path === '/gestionables-asesores'
          ? 'NOVONET'
          : mod.path === '/gestionables-velsa' ? 'VELSA' : null;
        if (String(mod.path || '').startsWith('/bolsa-leads')) { if (!puedeAccederBolsaLeads()) return false; }   // admin + gerencia (GERENTE, GERENCIA X…)
        else if (empresaGestionables ? !puedeAccederGestionables(empresaGestionables) : !allowed) return false;
      }
      if (!q) return true;
      return mod.title.toLowerCase().includes(q) || mod.desc.toLowerCase().includes(q);
    });
  }, [modules, userRol, usuario, query, accesoTareas]);

  const grouped = useMemo(() => {
    const out = {};
    for (const mod of filtered) {
      if (!out[mod.cat]) out[mod.cat] = [];
      out[mod.cat].push(mod);
    }
    return out;
  }, [filtered]);

  // Categorías con al menos un módulo visible (respeta permisos y búsqueda activa).
  const categoriasDisponibles = useMemo(
    () => Object.keys(CATEGORIES).filter((k) => grouped[k]?.length > 0),
    [grouped]
  );

  // Accesos rápidos del encabezado: baja suavemente hasta la sección elegida.
  const irACategoria = (catKey) => {
    document.getElementById(`cat-${catKey}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";

  return (
    <div className="animate-fade-in-up pb-12">
      {/* Hero header */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0f2147] via-[#13295a] to-[#0b1a38] px-8 py-9 mb-8 shadow-xl">
        <div className="absolute -top-20 -right-20 w-72 h-72 rounded-full bg-blue-500/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-10 w-72 h-72 rounded-full bg-indigo-400/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col md:flex-row md:items-end md:justify-between gap-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/10 px-3 py-1 text-[12px] font-medium text-slate-200 mb-3">
              <LayoutGrid size={14} className="text-blue-300" />
              Centro de Aplicaciones
            </div>
            <h1 className="text-3xl md:text-[34px] font-bold text-white tracking-tight">
              {greeting}{nombre ? `, ${nombre}` : ""}
            </h1>
            <p className="text-slate-400 mt-1.5 text-[15px]">
              Selecciona un módulo para gestionar tus operaciones — {filtered.length} disponibles para tu perfil.
            </p>
          </div>

          <div className="relative w-full md:w-80">
            <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar módulo…"
              className="w-full rounded-xl bg-white/10 border border-white/10 text-white placeholder:text-slate-400 text-sm pl-10 pr-4 py-2.5 outline-none focus:bg-white/15 focus:border-white/20 transition-colors"
            />
          </div>
        </div>

        {/* Accesos rápidos por categoría (debajo del buscador) */}
        {categoriasDisponibles.length > 0 && (
          <div className="relative mt-6 pt-5 border-t border-white/10 flex flex-wrap md:justify-end gap-2">
            {categoriasDisponibles.map((catKey) => (
              <button
                key={catKey}
                type="button"
                onClick={() => irACategoria(catKey)}
                className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/10 px-3.5 py-1.5 text-[12.5px] font-medium text-slate-100 hover:bg-white/20 hover:border-white/25 transition-colors"
              >
                {CATEGORIES[catKey].label}
                <span className="rounded-full bg-white/15 px-1.5 text-[11px] text-slate-300">
                  {grouped[catKey].length}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Grupos por categoría */}
      {Object.keys(CATEGORIES).map((catKey) => {
        const items = grouped[catKey];
        if (!items || items.length === 0) return null;
        const cat = CATEGORIES[catKey];
        return (
          <section key={catKey} id={`cat-${catKey}`} className="mb-9 scroll-mt-24">
            <div className="flex items-center gap-2.5 mb-4">
              <span className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${CORPORATIVO.chip}`}>
                {cat.label}
              </span>
              <span className="text-[12px] text-slate-400">{items.length} módulo{items.length !== 1 ? "s" : ""}</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {items.map((mod) => {
                const Icon = mod.icon;
                return (
                  <div
                    key={mod.path}
                    onClick={() => navigate(mod.path)}
                    className={`group relative p-6 rounded-2xl bg-white border border-slate-200/80 hover:border-slate-300 transition-all duration-300 cursor-pointer shadow-card ${CORPORATIVO.glow} hover:-translate-y-1 overflow-hidden`}
                  >
                    <div className={`w-12 h-12 rounded-xl flex items-center justify-center mb-4 ${CORPORATIVO.iconBox} group-hover:scale-110 transition-transform duration-300`}>
                      <Icon size={22} strokeWidth={2} />
                    </div>

                    <h3 className="text-[17px] font-bold text-slate-800 mb-1.5 group-hover:text-slate-900 transition-colors">
                      {mod.title}
                    </h3>
                    <p className="text-[13px] text-slate-500 leading-relaxed pr-6">
                      {mod.desc}
                    </p>

                    <div className="absolute bottom-5 right-5 opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-300 text-slate-400">
                      <ArrowRight size={18} />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {filtered.length === 0 && (
        <div className="text-center py-16 text-slate-400">
          <Search size={28} className="mx-auto mb-3 opacity-50" />
          <p className="text-sm">No se encontraron módulos para “{query}”.</p>
        </div>
      )}
    </div>
  );
}
