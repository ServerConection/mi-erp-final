import { useState, useEffect, useRef } from "react";
import { Outlet, useNavigate, useLocation } from "react-router-dom";
import { getSocketCompartido } from "../utils/socketCompartido";
import { leerModoOscuro, guardarModoOscuro, aplicarModoOscuro } from "../utils/modoOscuro";
import { puedeAccederGestionables, puedeAccederBolsaLeads } from '../utils/accesoGestionables';
import { rutaPermitidaAnalista, rutaPermitidaAtc } from '../utils/accesoAnalista';
import { puedeAccederAutomarcador } from '../utils/accesoAutomarcador';
import { puedeAccederAdministracion, puedeAccederBilletera, puedeAccederComisiones, puedeAccederHorarios, puedeVerMenuAdministracion } from '../utils/accesoAdministracion';
import { registrarVisita, obtenerFavoritos, EVENTO_FAVORITOS } from '../utils/favoritosModulos';
import {
  BarChart3, Microscope, RadioTower, TrendingUp, Sprout, Bot, FolderKanban, User,
  CheckCircle2, Circle, Flag, Clock3, Phone, FileText, ClipboardList, Coins, Users,
  IdCard, Stethoscope, Receipt, Brain, Handshake, Activity, LifeBuoy, ShoppingCart,
  Monitor, Bell, SearchCheck, Search, Shuffle, Tv, Smartphone, Package, Megaphone,
  BookOpen, FileSpreadsheet, Folder, Briefcase, CreditCard, MessageCircle, Home,
  Target, Headset, PhoneCall, AlarmClock, Sparkles, PhoneOff, X,
} from "lucide-react";

const API = import.meta.env.VITE_API_URL;

// ─────────────────────────────────────────────────────────────────────────────
// RUTAS QUE NO REQUIEREN PERMISOS ESPECIALES
// ─────────────────────────────────────────────────────────────────────────────
const RUTAS_PUBLICAS = ['/broadcast'];
// Soporte Desarrollo: cualquier perfil puede reportar una falla o pedir usuarios.
const RUTA_SOPORTE = '/soporte';
const RUTA_NOVONET_ACCESS = '/conexiones';
// Carpeta Compartida (manuales): visible para TODOS los perfiles.
const RUTA_CARPETA_COMPARTIDA = '/carpeta-compartida';

// ─────────────────────────────────────────────────────────────────────────────
// SOCKET SINGLETON
// ─────────────────────────────────────────────────────────────────────────────
let socketSingleton = null;

const getSocket = () => {
  if (!socketSingleton) {
    // Socket unico de la app (reconexion y token ya se manejan alli).
    socketSingleton = getSocketCompartido();
    // Refrescar el token en cada reintento (si venció, el nuevo login lo repone)
    socketSingleton.io.on("reconnect_attempt", () => {
      socketSingleton.auth = { token: localStorage.getItem("token") };
    });
    socketSingleton.on("connect", () => {
      console.log("[Socket] Conectado:", socketSingleton.id);
    });
    socketSingleton.on("connect_error", (err) => {
      console.warn("[Socket] Error de conexión:", err.message);
    });
  }
  return socketSingleton;
};

// ─────────────────────────────────────────────────────────────────────────────
// SONIDOS
// ─────────────────────────────────────────────────────────────────────────────
const playSound = (tipo) => {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const sounds = {
      chime:    [{ freq: 523.25, t: 0, dur: .2 }, { freq: 659.25, t: .15, dur: .2 }, { freq: 783.99, t: .3, dur: .3 }],
      alerta:   [{ freq: 880, t: 0, dur: .15 }, { freq: 880, t: .25, dur: .15 }, { freq: 1100, t: .45, dur: .3 }],
      victoria: [{ freq: 523.25, t: 0, dur: .15 }, { freq: 659.25, t: .1, dur: .15 }, { freq: 783.99, t: .2, dur: .15 }, { freq: 1046.5, t: .3, dur: .4 }],
      error:    [{ freq: 440, t: 0, dur: .2 }, { freq: 330, t: .2, dur: .3 }],
    };
    (sounds[tipo] || sounds.chime).forEach(({ freq, t, dur }) => {
      if (!freq) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = tipo === "victoria" ? "triangle" : "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, ctx.currentTime + t);
      gain.gain.linearRampToValueAtTime(0.3, ctx.currentTime + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + dur);
      osc.start(ctx.currentTime + t);
      osc.stop(ctx.currentTime + t + dur + 0.05);
    });
  } catch (_) {}
};

// ─────────────────────────────────────────────────────────────────────────────
// PARTÍCULAS
// ─────────────────────────────────────────────────────────────────────────────
const CONFETTI_COLORS = ["#fbbf24","#10b981","#f97316","#f472b6","#60a5fa","#a78bfa","#34d399"];

function Particulas({ efecto }) {
  const pieces = Array.from({ length: 50 }, (_, i) => i);
  if (!efecto || efecto === "ninguno") return null;
  return (
    <div style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 1 }}>
      {pieces.map(i => {
        if (efecto === "confeti") return (
          <div key={i} style={{
            position: "absolute", top: "-20px",
            left: `${Math.random() * 100}%`,
            width: `${6 + Math.random() * 8}px`, height: `${10 + Math.random() * 10}px`,
            background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
            borderRadius: i % 3 === 0 ? "50%" : "2px",
            animation: `confettiFall ${1.5 + Math.random() * 2}s ${Math.random() * 0.8}s ease-in forwards`,
          }} />
        );
        if (efecto === "alertaroja") return (
          <div key={i} style={{
            position: "absolute", inset: 0,
            border: "10px solid #ef4444",
            animation: "alertFlash .5s ease-in-out infinite",
            pointerEvents: "none",
          }} />
        );
        if (efecto === "estrellas") return (
          <div key={i} style={{
            position: "absolute",
            left: `${Math.random() * 100}%`, top: `${Math.random() * 100}%`,
            width: `${4 + Math.random() * 6}px`, height: `${4 + Math.random() * 6}px`,
            background: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
            borderRadius: "50%",
            animation: `starTwinkle ${1 + Math.random() * 2}s ${Math.random() * 2}s ease-in-out infinite`,
          }} />
        );
        return null;
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// DATOS VIVOS
// ─────────────────────────────────────────────────────────────────────────────
function DatosVivos({ tipo, datos, colorTexto }) {
  if (!datos) return null;
  const s = { color: colorTexto };

  if ((tipo === "top_asesores" || tipo === "top_activas") && Array.isArray(datos)) return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "center", marginTop: 16 }}>
      {datos.slice(0, 5).map((a, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 12,
          background: "rgba(255,255,255,.12)", borderRadius: 10, padding: "7px 20px", minWidth: 260 }}>
          <span style={{ fontSize: 18 }}>{["🥇","🥈","🥉","4️⃣","5️⃣"][i]}</span>
          <span style={{ fontSize: 14, fontWeight: 800, flex: 1, ...s }}>{a.nombre}</span>
          <span style={{ fontSize: 18, fontWeight: 900, color: "#fbbf24" }}>
            {a.ingresos ?? a.activas}
          </span>
        </div>
      ))}
    </div>
  );

  if (tipo === "sin_ventas" && Array.isArray(datos)) return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center",
      maxWidth: 560, margin: "16px auto 0" }}>
      {datos.slice(0, 10).map((nombre, i) => (
        <span key={i} style={{ background: "rgba(239,68,68,.25)", borderRadius: 20,
          padding: "4px 12px", fontSize: 13, fontWeight: 700, ...s }}>{nombre}</span>
      ))}
    </div>
  );

  if (tipo === "resumen_dia" && datos && !Array.isArray(datos)) return (
    <div style={{ display: "flex", gap: 24, justifyContent: "center", marginTop: 16 }}>
      {[
        { label: "Ingresos Jot", val: datos.ingresos_hoy,   color: "#34d399" },
        { label: "Activas",      val: datos.activas_hoy,    color: "#60a5fa" },
        { label: "Gest. Diaria", val: datos.gestion_diaria, color: "#fbbf24" },
      ].map(({ label, val, color }) => (
        <div key={label} style={{ textAlign: "center",
          background: "rgba(255,255,255,.1)", borderRadius: 12, padding: "12px 20px" }}>
          <div style={{ fontSize: 36, fontWeight: 900, color, lineHeight: 1 }}>{val ?? 0}</div>
          <div style={{ fontSize: 10, fontWeight: 700, ...s, opacity: .7,
            textTransform: "uppercase", letterSpacing: ".1em", marginTop: 4 }}>{label}</div>
        </div>
      ))}
    </div>
  );

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// BROADCAST OVERLAY
// ─────────────────────────────────────────────────────────────────────────────
const TIPO_ICONOS = {
  urgente: "🚨", prevencion: "⚠️", logro: "🏆", info: "📢", personalizado: "✨",
};

function BroadcastOverlay({ mensaje, onClose }) {
  const [progreso,      setProgreso]      = useState(100);
  const [audioBlocked,  setAudioBlocked]  = useState(false);
  const intervalRef = useRef(null);
  const audioRef    = useRef(null);
  const playTimerRef = useRef(null);

  const tryPlay = () => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = 0;
    audioRef.current.play()
      .then(() => setAudioBlocked(false))
      .catch(() => setAudioBlocked(true));
  };

  useEffect(() => {
    if (!mensaje) return;
    setProgreso(100);
    setAudioBlocked(false);

    // Diferir play para dar tiempo al DOM + ref
    playTimerRef.current = setTimeout(tryPlay, 150);

    const duracion = (parseInt(mensaje.duracion) || 30) * 1000;
    const paso = 100 / (duracion / 100);
    intervalRef.current = setInterval(() => {
      setProgreso(p => {
        if (p - paso <= 0) {
          clearInterval(intervalRef.current);
          if (audioRef.current) { audioRef.current.pause(); audioRef.current.currentTime = 0; }
          onClose();
          return 0;
        }
        return p - paso;
      });
    }, 100);
    return () => {
      clearTimeout(playTimerRef.current);
      clearInterval(intervalRef.current);
      if (audioRef.current) { audioRef.current.pause(); }
    };
  }, [mensaje]);

  if (!mensaje) return null;

  const colorFondo = mensaje.color_fondo || "#0f172a";
  const colorTexto = mensaje.color_texto || "#ffffff";
  // audio_url puede ser ruta relativa (/uploads/...) o URL externa
  const audioSrc = mensaje.audio_url
    ? (mensaje.audio_url.startsWith('http') ? mensaje.audio_url : `${API}${mensaje.audio_url}`)
    : null;

  return (
    <div style={{
      position: "fixed", inset: 0, zIndex: 9999,
      background: colorFondo,
      display: "flex", alignItems: "center", justifyContent: "center",
      flexDirection: "column",
      animation: "broadcastIn .4s cubic-bezier(.34,1.56,.64,1) forwards",
    }}>
      <style>{`
        @keyframes broadcastIn { from { opacity:0; transform:scale(.92); } to { opacity:1; transform:scale(1); } }
        @keyframes confettiFall { 0% { transform:translateY(-10px) rotate(0deg); opacity:1; } 100% { transform:translateY(110vh) rotate(720deg); opacity:0; } }
        @keyframes alertFlash { 0%,100% { opacity:.08; } 50% { opacity:.4; } }
        @keyframes starTwinkle { 0%,100% { transform:scale(1); opacity:.8; } 50% { transform:scale(2.5); opacity:1; } }
        @keyframes pulseIcon { 0%,100% { transform:scale(1); } 50% { transform:scale(1.15); } }
      `}</style>

      {/* Audio adjunto — se reproduce automáticamente */}
      {audioSrc && (
        <audio ref={audioRef} src={audioSrc} preload="auto" />
      )}

      <Particulas efecto={mensaje.efecto} />

      {mensaje.imagen_url && (
        <img src={`${API}${mensaje.imagen_url}`} alt=""
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%",
            objectFit: "cover", opacity: .2, zIndex: 0 }} />
      )}

      <div style={{ position: "relative", zIndex: 2, textAlign: "center",
        maxWidth: "75vw", padding: "0 20px" }}>
        <div style={{ fontSize: "min(8vw,72px)", marginBottom: "2vh",
          animation: "pulseIcon 1.8s ease-in-out infinite" }}>
          {TIPO_ICONOS[mensaje.tipo] || "📢"}
        </div>
        <div style={{
          fontSize: "min(5vw,52px)", fontWeight: 900,
          color: colorTexto, textTransform: "uppercase",
          letterSpacing: ".03em", lineHeight: 1.1,
          textShadow: "0 4px 20px rgba(0,0,0,.4)",
          marginBottom: "2vh", wordBreak: "break-word",
        }}>
          {mensaje.titulo}
        </div>
        {mensaje.mensaje && (
          <div style={{ fontSize: "min(2.4vw,24px)", fontWeight: 600,
            color: colorTexto, opacity: .9, lineHeight: 1.5,
            maxWidth: "55vw", margin: "0 auto 2vh", wordBreak: "break-word" }}>
            {mensaje.mensaje}
          </div>
        )}
        <DatosVivos tipo={mensaje.datos_vivos} datos={mensaje.datosVivos} colorTexto={colorTexto} />
        {/* Audio: botón manual si autoplay fue bloqueado */}
        {audioSrc && audioBlocked && (
          <button
            onClick={tryPlay}
            style={{
              marginTop: 14, padding: "8px 20px", borderRadius: 10,
              background: "rgba(255,255,255,.20)", border: "1px solid rgba(255,255,255,.35)",
              color: colorTexto, fontSize: 13, fontWeight: 700, cursor: "pointer",
              backdropFilter: "blur(6px)",
            }}>
            🔊 Reproducir audio
          </button>
        )}
        {audioSrc && !audioBlocked && (
          <div style={{ marginTop: 10, fontSize: 12, color: colorTexto, opacity: .5, fontWeight: 600 }}>
            🎵 Audio en reproducción
          </div>
        )}
      </div>

      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0,
        height: 5, background: "rgba(255,255,255,.15)", zIndex: 3 }}>
        <div style={{ height: "100%", width: `${progreso}%`,
          background: colorTexto, transition: "width .1s linear" }} />
      </div>

      <div style={{ position: "absolute", top: 16, right: 16, zIndex: 4,
        display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 11, color: colorTexto, opacity: .5, fontWeight: 700 }}>
          {Math.ceil(progreso * parseInt(mensaje.duracion || 30) / 100)}s
        </span>
        <button onClick={onClose}
          style={{ background: "rgba(255,255,255,.15)", border: "1px solid rgba(255,255,255,.3)",
            borderRadius: "50%", width: 38, height: 38, cursor: "pointer",
            color: colorTexto, fontSize: 16, display: "flex",
            alignItems: "center", justifyContent: "center",
            backdropFilter: "blur(8px)" }}>
          ✕
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MENÚ
// ─────────────────────────────────────────────────────────────────────────────
// ── Helpers de acceso por perfil/empresa ──────────────────────────────────────
const isAdmin     = (p)    => p === 'ADMINISTRADOR';
const isPerfilDatos = (p) => p === 'DATOS';
const PERMISOS_CORPORATIVOS = new Set([
  'Indicadores', 'IndicadoresVelsa',
  'VistaAsesor', 'VistaAsesorVelsa',
  'SeguimientoVentas', 'SeguimientoVelsa',
]);
const tienePermisoCorporativo = (perfil, permiso) =>
  ['ADMINISTRADOR', 'DATOS'].includes(String(perfil || '').trim().toUpperCase())
  && PERMISOS_CORPORATIVOS.has(permiso);
const esPerfilGerencia = (perfil = '') => {
  const valor = String(perfil).trim().toUpperCase();
  return valor === 'GERENCIA' || valor === 'GERENTE' || /^GEREN(?:CIA|TE)[ _-]/.test(valor);
};
const isAnalGer   = (p)    => p === 'ANALISTA' || p === 'GERENCIA' || isPerfilDatos(p);
const forEmpresa  = (p, e, emp) => isAdmin(p) || isPerfilDatos(p) || (isAnalGer(p) && e === emp);
const esEmpresaVentaenlinea = (empresa = '') => empresa.replace(/[^A-Z0-9]/g, '') === 'VENTAENLINEA';
const accesoVentaenlinea = (perfil, empresa) => isAdmin(perfil) || esEmpresaVentaenlinea(empresa);
const esJasimbana = (usuario = '') => String(usuario).trim().toLowerCase() === 'jasimbana';
const rutaRepartoTV = (usuario = '') => {
  const login = String(usuario).trim().toLowerCase();
  if (login === 'tvnovo') return '/gestionables-asesores';
  if (login === 'tvvelsa') return '/gestionables-velsa';
  return null;
};
const PERFILES_MENU_RESTRINGIDO = new Set(['ATC', 'ANALISTA', 'CONTABILIDAD', 'CAPACITACION_DE']);
const RUTAS_CONTABILIDAD = new Set(['/', '/comisiones', '/billetera', RUTA_NOVONET_ACCESS]);
const RUTAS_CAPACITACION_DE = new Set([
  '/', RUTA_NOVONET_ACCESS, RUTA_SOPORTE, '/tareas', '/chat', '/evaluaciones', '/indicadores', '/indicadores-velsa',
  '/whatsapp/lineas', '/whatsapp/inbox', '/whatsapp/campanas',
  '/whatsapp/chatbots', '/whatsapp/contactos', '/whatsapp/presentacion',
]);
const rutaPermitidaPerfilRestringido = (perfil, ruta, usuario) => {
  // CONTABILIDAD conserva Soporte, pero no puede ver ni abrir Carpeta Compartida.
  if (perfil === 'CONTABILIDAD') return RUTAS_CONTABILIDAD.has(ruta) || ruta === RUTA_SOPORTE;
  if (perfil === 'CAPACITACION_DE') return RUTAS_CAPACITACION_DE.has(ruta);
  if (ruta === RUTA_NOVONET_ACCESS) return true;
  if (ruta === RUTA_SOPORTE) return true;
  if (ruta === RUTA_CARPETA_COMPARTIDA) return true;
  if (!PERFILES_MENU_RESTRINGIDO.has(perfil)) return true;
  if (perfil === 'ANALISTA') return rutaPermitidaAnalista(ruta, usuario);
  return perfil === 'ATC' && rutaPermitidaAtc(ruta);
};

// ─────────────────────────────────────────────────────────────────────────────
// ICONOS DEL MENÚ: emoji → icono de línea blanco (estilo corporativo, 2026-12-17)
// ─────────────────────────────────────────────────────────────────────────────
// Los ítems siguen guardando su emoji en `icon`; aquí solo se traduce al dibujar.
// Se normaliza quitando el selector de variante (U+FE0F) para que "🗂️" y "🗂" coincidan.
const normalizarEmoji = (e) => String(e || '').replace(/\uFE0F/g, '').trim();
const ICONOS_MENU = Object.fromEntries(Object.entries({
  '☎': PhoneCall, '🏠': Home, '🕘': Clock3, '⏰': AlarmClock, '📞': Phone,
  '📊': BarChart3, '🔬': Microscope, '📈': TrendingUp, '🌱': Sprout, '🛒': ShoppingCart,
  '🟢': Activity, '🤝': Handshake, '👤': User, '✔': CheckCircle2, '📺': Tv,
  '📡': RadioTower, '🚩': Flag, '📝': FileText, '💼': Briefcase, '📋': ClipboardList,
  '🔍': Search, '🖥': Monitor, '📦': Package, '🟣': Circle, '🔀': Shuffle,
  '💰': Coins, '🔎': SearchCheck, '🗂': FolderKanban, '👥': Users, '💳': CreditCard,
  '🧾': Receipt, '🩺': Stethoscope, '🎯': Target, '📘': BookOpen, '🔔': Bell,
  '🤖': Bot, '📱': Smartphone, '💬': MessageCircle, '📣': Megaphone, '🪪': IdCard,
  '🎧': Headset, '📗': FileSpreadsheet, '🛟': LifeBuoy, '📁': Folder, '🧠': Brain,
  '✨': Sparkles, '🚫': PhoneOff,
}).map(([emoji, Icono]) => [normalizarEmoji(emoji), Icono]));

// Dibuja el icono del menú en blanco. Si un emoji nuevo no está en la tabla,
// se muestra como silueta blanca para no romper el estilo de un solo color.
function IconoMenu({ emoji, size = 18, activo = false }) {
  const Icono = ICONOS_MENU[normalizarEmoji(emoji)];
  const color = activo ? "#ffffff" : "rgba(255,255,255,.82)";
  if (Icono) return <Icono size={size} strokeWidth={2} color={color} style={{ flexShrink: 0 }} />;
  return (
    <span style={{ fontSize: size * 0.95, lineHeight: 1, flexShrink: 0, filter: "grayscale(1) brightness(0) invert(1)", opacity: activo ? 1 : 0.82 }}>
      {emoji}
    </span>
  );
}

// Lista de IDs de grupos colapsables — se usa para inicializar openGroups
const GROUP_IDS = [
  "indicadores", "vista-asesor", "seguimiento", "redes", "ventas",
  "backoffice", "reportes", "resumenes", "administracion",
  "broadcast", "wabot", "diversion",
];

const ALL_MENU_ITEMS = [
  // Menú ordenado por categorías (2026-12-17). Cada `isSeparator` dibuja el título
  // de su categoría; si el usuario no ve ningún módulo de ella, el título se oculta.
  { name: "Inicio", path: "/", icon: "🏠", permiso: null },

  { isSeparator: true, name: "sep-analitica", label: "Analítica & Reportes" },
  { name: 'Llamadas', path: '/llamadas', icon: '☎', accessCheck: p => !!p && !['ASESOR', 'USUARIO'].includes(p.trim().toUpperCase()) },

  // ── Indicadores ──────────────────────────────────────────────────────────
  { name: "Indicadores", path: null, icon: "📊", isGroup: true, groupId: "indicadores" },
  { name: "Indicadores NOVONET",        path: "/indicadores",              icon: "📊", permiso: "Indicadores",      isChild: true, group: "indicadores" },
  { name: " Reporte Detalle NOVONET", path: "/reporte-detalle-novonet",  icon: "🔬", permiso: "Indicadores",      isChild: true, group: "indicadores" },
  { name: "Comparativa Sup.",           path: "/comparativa-supervisores", icon: "📈", permiso: "Indicadores",      isChild: true, group: "indicadores" },
  { name: "Indicadores VELSA",          path: "/indicadores-velsa",        icon: "📊", permiso: "IndicadoresVelsa", isChild: true, group: "indicadores" },
  { name: " Reporte Detalle VELSA",   path: "/reporte-detalle-velsa",    icon: "🔬", permiso: "IndicadoresVelsa", isChild: true, group: "indicadores" },
  { name: 'Indicadores Semillero', path: '/indicadores-semillero', icon: '🌱', isChild: true, group: 'indicadores' },
  { name: " Reporte Detalle SEMILLERO", path: "/reporte-detalle-semillero", icon: "🔬", permiso: "Indicadores", isChild: true, group: "indicadores" },
  { name: "Indicadores VENTAENLINEA", path: "/indicadores-ventaenlinea", icon: "🛒", accessCheck: accesoVentaenlinea, isChild: true, group: "indicadores" },
  { name: " Reporte Detalle VENTAENLINEA", path: "/reporte-detalle-ventaenlinea", icon: "🔬", accessCheck: accesoVentaenlinea, isChild: true, group: "indicadores" },

  // BitrixLive: todos los perfiles EXCEPTO ASESOR y CONSULTOR (acceso frecuente → fuera de grupo)
  { name: " Bitrix Live",     path: "/bitrix-live",  icon: "🟢",
    accessCheck: (p, _e, usuario) => esJasimbana(usuario) || (p !== 'ASESOR' && p !== 'CONSULTOR') },

  // ── Redes ────────────────────────────────────────────────────────────────
  // Reactivados (Redes, 2026-08-19). Habían quedado ocultos desde gerencia,
  // 2026-08, dejando solo WinTracker visible.
  { name: "WinTracker", path: "/redes-wintracker", icon: "📺", permiso: "Redes" },
  { name: "Redes Agencia", path: "/redes-agencia", icon: "📡", permiso: "Redes" },
  { name: "Redes NOVONET", path: "/redes",       icon: "🚩", permiso: "Redes" },
  { name: "Redes VELSA",   path: "/redes-velsa", icon: "🚩", permiso: "RedesVelsa" },

  { isSeparator: true, name: "sep-ventas", label: "Ventas & Seguimiento" },
  // NEXO IA: copiloto comercial. Antes solo estaba en el dashboard; misma ruta, sin restricción de perfil.
  { name: "NEXO IA", path: "/nexo-ia", icon: "✨", accessCheck: () => true },

  // Campañas de llamadas por WhatsApp Desktop: asesores llaman, supervisión controla.
  { name: "Llamadas WhatsApp", path: "/llamadas-whatsapp", icon: "📱", accessCheck: (p) => ['ASESOR', 'USUARIO'].includes(p) || puedeAccederAutomarcador(p) },

  // Mis negociaciones (deals Bitrix): solo administradores.
  { name: " Mis negociaciones", path: "/mis-negociaciones", icon: "🤝", accessCheck: (p) => isAdmin(p) },

  // ── Vista Asesor ─────────────────────────────────────────────────────────
  { name: "Vista Asesor", path: null, icon: "👤", isGroup: true, groupId: "vista-asesor" },
  { name: "Vista Asesor NOVONET", path: "/vista-asesor",       icon: "👤", permiso: "VistaAsesor",      isChild: true, group: "vista-asesor" },
  { name: "Vista Asesor VELSA",   path: "/vista-asesor-velsa", icon: "👤", permiso: "VistaAsesorVelsa", isChild: true, group: "vista-asesor" },
  { name: "Vista Asesor SEMILLERO", path: "/vista-asesor-semillero", icon: "🌱", isChild: true, group: "vista-asesor" },

  // ── Seguimiento de venta ─────────────────────────────────────────────────
  { name: "Seguimiento", path: null, icon: "✔️", isGroup: true, groupId: "seguimiento" },
  { name: "Seguimiento NOVONET", path: "/seguimiento-ventas", icon: "✔️", permiso: "SeguimientoVentas", isChild: true, group: "seguimiento" },
  { name: "Seguimiento VELSA",   path: "/seguimiento-velsa",  icon: "✔️", permiso: "SeguimientoVelsa",  isChild: true, group: "seguimiento" },
  { name: "Seguimiento SEMILLERO", path: "/seguimiento-semillero", icon: "🌱", isChild: true, group: "seguimiento" },

  // ── Ventas ───────────────────────────────────────────────────────────────
  { name: "Ventas", path: null, icon: "📝", isGroup: true, groupId: "ventas" },
  { name: "Ventas Formulario", path: "/ventas",      icon: "📝", permiso: "VentasFormulario", isChild: true, group: "ventas" },
  { name: " Ingresar Venta", path: "/nueva-venta",  icon: "💼",
    accessCheck: (p) => p !== 'ASESOR' && p !== 'CONSULTOR', isChild: true, group: "ventas" },
  { name: " Mis ventas pendientes", path: "/mis-ventas-pendientes", icon: "📋",
    accessCheck: (p) => p !== 'CONSULTOR', isChild: true, group: "ventas" },
  { name: " Catálogo de planes", path: "/catalogo-planes", icon: "📊",
    accessCheck: (p) => p !== 'ASESOR' && p !== 'CONSULTOR', isChild: true, group: "ventas" },

  // ── Backoffice ───────────────────────────────────────────────────────────
  // Lista blanca, no lista negra. El filtro anterior era
  // `p !== 'ASESOR' && p !== 'CONSULTOR'`, y como en la base los asesores
  // están como 'USUARIO' (no 'ASESOR'), los 93 vendedores veían este menú.
  // Debe coincidir con PERFILES_BACKOFFICE de backend/src/routes/backoffice.routes.js.
  { name: "Backoffice", path: null, icon: "🔍", isGroup: true, groupId: "backoffice" },
  { name: " Core Backoffice", path: "/vista-backoffice", icon: "🖥️",
    accessCheck: (p) => ['ADMINISTRADOR', 'ATC'].includes(p),
    isChild: true, group: "backoffice" },

  // ── Resumenes ────────────────────────────────────────────────────────────
  // Retirado del menú a pedido de gerencia (2026-09-06): no se usaba.
  // Las rutas /resumen-novonet y /resumen-velsa siguen existiendo y funcionando
  // por si alguien tiene el enlace guardado; solo se quitó la entrada del menú.
  // Para devolverlo, descomentar estas tres líneas.
  // { name: "Resumenes", path: null, icon: "📦", isGroup: true, groupId: "resumenes" },
  // { name: "Resumen NOVONET", path: "/resumen-novonet", icon: "📊", permiso: "ResumenNovonet", isChild: true, group: "resumenes" },
  // { name: "Resumen VELSA",   path: "/resumen-velsa",   icon: "🟣", permiso: "ResumenVelsa",   isChild: true, group: "resumenes" },

  { isSeparator: true, name: "sep-equipo", label: "Equipo & Operación" },
  // ── NOVONET ACCESS (asistencia / conexión) — visible para todos los perfiles
  { name: "NOVONET ACCESS", path: RUTA_NOVONET_ACCESS, icon: "🕘", accessCheck: () => true },
  // Horarios semanales: supervisores consultan; administradores y gerencia también editan.
  { name: "Horarios", path: "/horarios", icon: "⏰", accessCheck: (p, _e, usuario) => puedeAccederHorarios(p, usuario) },
  // Piloto de llamadas WhatsApp Desktop ocultas: solo administradores.
  { name: "Piloto Llamadas", path: "/piloto-llamadas", icon: "📞", accessCheck: (p) => isAdmin(p) },

  // Asesores comisionistas: control de conexión para la toma de leads.
  { name: "Reparto de Gestionables", path: "/gestionables-asesores", icon: "📋",
    accessCheck: () => puedeAccederGestionables('NOVONET') },
  { name: "Reparto de Gestionables Velsa", path: "/gestionables-velsa", icon: "🟣",
    accessCheck: () => puedeAccederGestionables('VELSA') },
  { name: "Reparto de Gestionables Semillero", path: "/gestionables-semillero", icon: "🌱",
    accessCheck: () => puedeAccederGestionables('SEMILLERO') },
  { name: "Bolsa Leads", path: "/bolsa-leads", icon: "🔀",
    accessCheck: () => puedeAccederBolsaLeads() },
  { name: "Costos Bolsa Leads", path: "/bolsa-leads/costos", icon: "💰",
    accessCheck: () => puedeAccederBolsaLeads() },
  { name: "Análisis Bolsa Leads", path: "/bolsa-leads/analisis", icon: "🔎",
    accessCheck: () => puedeAccederBolsaLeads() },

  // ── Administración ───────────────────────────────────────────────────────
  { name: "Administración", path: null, icon: "🗂️", isGroup: true, groupId: "administracion",
    accessCheck: (p) => puedeVerMenuAdministracion(p) },
  { name: "RRHH",       path: "/rrhh",       icon: "👥",
    accessCheck: (p) => p === 'TTHH' || p === 'ADMINISTRADOR',  isChild: true, group: "administracion" },
  { name: "Billetera",  path: "/billetera",  icon: "💳", accessCheck: (p) => puedeAccederBilletera(p), isChild: true, group: "administracion" },
  { name: "Modalidad de asistencia", path: "/configuracion-asistencia", icon: "🕘",
    accessCheck: (p) => p === 'ADMINISTRADOR', isChild: true, group: "administracion" },
  { name: "Comisiones", path: "/comisiones", icon: "💰",
    accessCheck: (p) => puedeAccederComisiones(p), isChild: true, group: "administracion" },
  { name: "Rol de Pagos", path: "/rol-pagos", icon: "🧾",
    accessCheck: (p) => puedeAccederAdministracion(p), isChild: true, group: "administracion" },
  { name: "Forecast NOVONET", path: "/forecast-novonet", icon: "📈",
    accessCheck: (p) => puedeAccederAdministracion(p), isChild: true, group: "administracion" },
  { name: "Forecast VELSA", path: "/forecast-velsa", icon: "📊",
    accessCheck: (p) => puedeAccederAdministracion(p), isChild: true, group: "administracion" },
  // Mapa de salud del ERP: solo administradores — muestra el estado interno.
  { name: "Salud del sistema", path: "/salud", icon: "🩺",
    accessCheck: (p) => p === 'ADMINISTRADOR', isChild: true, group: "administracion" },
  // Reporte Gerencial: inversion, costo por venta y margen. Direccion y admin.
  { name: "Reporte Gerencial", path: "/reporte-gerencial", icon: "📈",
    accessCheck: (p) => puedeAccederAdministracion(p), isChild: true, group: "administracion" },
  // Carga mensual del Excel de metas (asesor / supervisor / equipos) -> Reporte D-1
  { name: "Carga de Metas", path: "/carga-metas", icon: "🎯",
    accessCheck: (p) => puedeAccederAdministracion(p), isChild: true, group: "administracion" },
  { name: "Guía Comercial", path: "/guia-comercial", icon: "📘",
    accessCheck: (p) => p === 'ADMINISTRADOR', isChild: true, group: "administracion" },
  { name: "Configuración ATC", path: "/configuracion-atc", icon: "🔔",
    accessCheck: (p) => (p || '').toUpperCase() === 'ADMINISTRADOR', isChild: true, group: "administracion" },

  // Formularios fue retirado únicamente del menú lateral. Las rutas y sus
  // interfaces se mantienen intactas para no eliminar su implementación.

  { isSeparator: true, name: "sep-comunicacion", label: "Comunicación & WhatsApp" },
  // ── Broadcast por canal — acceso según empresa + perfil ─────────────────
  { name: "Broadcast", path: null, icon: "📡", isGroup: true, groupId: "broadcast" },
  { name: " Broadcast NOVONET", path: "/broadcast-novonet", icon: "📡",
    accessCheck: (p, e) => forEmpresa(p, e, 'NOVONET'), isChild: true, group: "broadcast" },
  { name: " Broadcast VELSA",   path: "/broadcast-velsa",   icon: "📡",
    accessCheck: (p, e) => forEmpresa(p, e, 'VELSA'), isChild: true, group: "broadcast" },

  // ── WaBot Masivos (grupo colapsable) ───────────────────────────────────────
  { name: "WaBot Masivos",  path: null, icon: "🤖", isGroup: true, groupId: "wabot",
    accessCheck: (p) => p !== 'CONSULTOR' },
  { name: "Mi Tablero WaBot", path: "/whatsapp/mi-tablero", icon: "📊", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  // Números bloqueados por WhatsApp (403), por asesor. Misma regla de acceso que WaBot (2026-12-18).
  { name: "Números Bloqueados", path: "/whatsapp/numeros-bloqueados", icon: "🚫", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  { name: "Líneas",      path: "/whatsapp/lineas",    icon: "📱", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  { name: "Inbox",       path: "/whatsapp/inbox",     icon: "💬", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  { name: "Campañas",    path: "/whatsapp/campanas",  icon: "📣", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  { name: "Chatbots",    path: "/whatsapp/chatbots",  icon: "🤖", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  { name: "Contactos",   path: "/whatsapp/contactos", icon: "👥", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  // Plantillas del Inbox: las gestionan administración, gerencia y supervisores.
  { name: "Plantillas",  path: "/whatsapp/plantillas", icon: "🗂️", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => { if (esJasimbana(u)) return true; const x = (p || '').toUpperCase(); return ['ADMINISTRADOR', 'SUPERVISOR', 'GERENCIA', 'GERENTE'].includes(x) || /^GEREN(CIA|TE)[ _-]/.test(x); } },
  { name: "Respaldos",   path: "/whatsapp/respaldos", icon: "🗂️", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => esJasimbana(u) || (p || '').toUpperCase() === 'ADMINISTRADOR' },
  { name: "Presentación", path: "/whatsapp/presentacion", icon: "🪪", isChild: true, group: "wabot", accessCheck: (p) => p !== 'CONSULTOR' },
  // Respaldos y Llamadas WA son herramientas exclusivas de administración.
  { name: "Llamadas WA",  path: "/whatsapp/llamadas",  icon: "📞", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => esJasimbana(u) || (p || '').toUpperCase() === 'ADMINISTRADOR' },
  // Panel de control de líneas: solo perfiles de mando (no asesores ni consultores)
  { name: "Control de líneas", path: "/whatsapp/control-lineas", icon: "📊", isChild: true, group: "wabot",
    accessCheck: (p) => ['ADMINISTRADOR', 'GERENCIA', 'DATOS', 'ANALISTA', 'SUPERVISOR'].includes((p || '').toUpperCase()) },
  // Bot Vendedor IA: prompt, reglas y conocimiento del bot de WhatsApp. Solo administración.
  { name: "Bot Vendedor IA", path: "/bot-vendedor", icon: "🤖", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => esJasimbana(u) || (p || '').toUpperCase() === 'ADMINISTRADOR' },
  // Bot ATC (piloto): filtra servicio al cliente en chats nuevos. Solo administración.
  { name: "Bot ATC", path: "/bot-atc", icon: "🎧", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => esJasimbana(u) || (p || '').toUpperCase() === 'ADMINISTRADOR' },
  // Auditoría de Bots: revisar y calificar los chats del Bot ATC y del Bot Vendedor.
  { name: "Auditoría de Bots", path: "/auditoria-bots", icon: "🛡️", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => esJasimbana(u) || ['ADMINISTRADOR', 'ANALISTA'].includes((p || '').toUpperCase()) },
  { name: "Uso y cobertura", path: "/whatsapp/uso", icon: "📈", isChild: true, group: "wabot",
    accessCheck: (p) => ['ADMINISTRADOR', 'GERENCIA', 'GERENTE', 'DATOS', 'ANALISTA', 'SUPERVISOR', 'COORDINADOR'].includes((p || '').toUpperCase()) },
  { name: "Apertura de chats", path: "/whatsapp/apertura-chats", icon: "👁️", isChild: true, group: "wabot",
    accessCheck: (p, _e, u) => esJasimbana(u) || (p || '').toUpperCase() === 'ADMINISTRADOR' },

  { isSeparator: true, name: "sep-herramientas", label: "Herramientas" },
  // ── Archivos compartidos (planillas colaborativas) ──────────────────────────
  // Visible para todos menos CONSULTOR: quien no tenga archivos compartidos
  // simplemente verá la lista vacía, y en cuanto le compartan uno aparece solo.
  { name: " Archivos Compartidos", path: "/archivos-compartidos", icon: "📗",
    accessCheck: (p) => p !== 'CONSULTOR' },

  // ── Soporte Desarrollo (mesa de ayuda) ─────────────────────────────────────
  { name: " Soporte Desarrollo", path: RUTA_SOPORTE, icon: "🛟", accessCheck: () => true },

  // ── Carpeta Compartida (manuales y documentos) ─────────────────────────────
  // Todos la ven y descargan; solo ADMINISTRADOR sube (lo valida el backend).
  { name: " Carpeta Compartida", path: RUTA_CARPETA_COMPARTIDA, icon: "📁", accessCheck: () => true },

  // ── Asistente de datos del ERP ──────────────────────────────────────────────
  { name: " Asistente ERP", path: "/asistente", icon: "🧠", accessCheck: (p) => p !== 'CONSULTOR' },
];

// ─────────────────────────────────────────────────────────────────────────────
// DASHBOARD LAYOUT
// ─────────────────────────────────────────────────────────────────────────────
// ── Buscador del menú lateral (2026-12-22) ──────────────────────────────────
// Normaliza para comparar sin tildes ni mayúsculas. Se hace carácter por
// carácter para que el texto normalizado mida lo mismo que el original y así
// poder resaltar la coincidencia en el nombre real.
const normalizarBusqueda = (texto) =>
  Array.from(String(texto || '')).map((ch) => {
    const n = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return n.length === ch.length ? n : ch.toLowerCase();
  }).join('');

const MAX_SUGERENCIAS = 8;

function TextoResaltado({ texto, consulta }) {
  const limpio = String(texto || '').trim();
  const q = normalizarBusqueda(consulta.trim());
  const idx = q ? normalizarBusqueda(limpio).indexOf(q) : -1;
  if (idx < 0) return <>{limpio}</>;
  return (
    <>
      {limpio.slice(0, idx)}
      <mark style={{ background: 'rgba(96,165,250,.28)', color: '#ffffff', borderRadius: 3, padding: '0 1px' }}>
        {limpio.slice(idx, idx + q.length)}
      </mark>
      {limpio.slice(idx + q.length)}
    </>
  );
}

export default function DashboardLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser]                             = useState(null);
  const [permisos, setPermisos]                     = useState([]);
  const [sidebarOpen, setSidebarOpen]               = useState(false);
  // Modo oscuro: lo elige cada persona y queda guardado en su navegador.
  // Al salir del layout (login) se quita, para no oscurecer esa pantalla.
  const [oscuro, setOscuro] = useState(leerModoOscuro);
  useEffect(() => {
    aplicarModoOscuro(oscuro);
    return () => aplicarModoOscuro(false);
  }, [oscuro]);
  const alternarOscuro = () => setOscuro((v) => { guardarModoOscuro(!v); return !v; });
    // Si el ERP se abre DENTRO de un iframe (por ejemplo la pestaña WABOT en
  // Bitrix), el menú lateral arranca contraído — no hay espacio para el
  // menú completo ahí, y adentro de Bitrix no tiene sentido navegar a otros
  // módulos del ERP. En una pestaña normal del navegador (no embebida) se
  // comporta exactamente igual que siempre, expandido.
  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState(() => {
    try { return window.self !== window.top; } catch { return true; }
  });
  const [broadcast, setBroadcast]                   = useState(null);
  // Grupos colapsables del menú (abierto si la ruta actual pertenece al grupo)
  const [openGroups, setOpenGroups] = useState(() => {
    const initial = {};
    GROUP_IDS.forEach(g => { initial[g] = false; });
    const actual = ALL_MENU_ITEMS.find(i => i.isChild && i.path === window.location.pathname);
    if (actual) initial[actual.group] = true;
    if (window.location.pathname.startsWith("/whatsapp")) initial.wabot = true;
    return initial;
  });
  const toggleGroup = (id) => setOpenGroups(prev => ({ ...prev, [id]: !prev[id] }));

  // Ref para acceder al user actualizado dentro del handler del socket
  // (evita el problema de closure obsoleto con useEffect de [])
  const userRef = useRef(null);

  const BG_IMAGE = "https://images.unsplash.com/photo-1451187580459-43490279c0fa?q=80&w=2072&auto=format&fit=crop";

  // ── Cargar usuario y permisos ───────────────────────────────────────────────
  useEffect(() => {
    const userData = localStorage.getItem("userProfile");
    if (!userData) {
      navigate("/login");
      return;
    }
    try {
      const parsedUser = JSON.parse(userData);
      userRef.current = parsedUser;   // ← siempre actualizado
      setUser(parsedUser);

      const perfil = (parsedUser.perfil || '').toUpperCase();
      const empresa = (parsedUser.empresa || '').toUpperCase();
      if (perfil === 'TV') {
        const rutaIndicadoresTV = empresa === 'NOVONET'
          ? '/indicadores'
          : empresa === 'VELSA' ? '/indicadores-velsa'
          : empresa === 'SEMILLERO' ? '/seguimiento-semillero' : '/';
        const rutaSeguimientoTV = empresa === 'NOVONET'
          ? '/seguimiento-ventas'
          : empresa === 'VELSA' ? '/seguimiento-velsa'
          : empresa === 'SEMILLERO' ? '/seguimiento-semillero' : null;
        const repartoTV = rutaRepartoTV(parsedUser.usuario || parsedUser.username);
        const rutaInicioTV = repartoTV || rutaIndicadoresTV;
        if (location.pathname !== rutaIndicadoresTV && location.pathname !== rutaSeguimientoTV && location.pathname !== '/llamadas' && location.pathname !== repartoTV) {
          navigate(rutaInicioTV, { replace: true });
        }
      }

      if (Array.isArray(parsedUser.permisos) && parsedUser.permisos.length > 0) {
        setPermisos(parsedUser.permisos);
      } else {
        if (!PERFILES_MENU_RESTRINGIDO.has(perfil) && !RUTAS_PUBLICAS.includes(location.pathname) && !(location.pathname === '/llamadas' && perfil && !['ASESOR', 'USUARIO'].includes(perfil))) {
          console.warn("Sin permisos definidos → cerrando sesión");
          navigate("/login");
        }
      }
    } catch (err) {
      console.error("Error parseando usuario:", err);
      navigate("/login");
    }
  }, [navigate]);

  // ── Socket.io para broadcasts ───────────────────────────────────────────────
  useEffect(() => {
    const socket = getSocket();

    const handleBroadcast = (data) => {
      // Filtrar por empresa: el backend emite a todos, aquí decidimos si mostrar
      const u      = userRef.current;
      const perfil = (u?.perfil  || '').toUpperCase();
      const emp    = (u?.empresa || '').toUpperCase();
      const canal  = (data.canal || '').toLowerCase();

      const debeVer =
        perfil === 'ADMINISTRADOR'  ||   // admin ve todo
        !canal                      ||   // sin canal = para todos
        canal === emp.toLowerCase();     // canal coincide con empresa del usuario

      if (!debeVer) return;

      setBroadcast(data);
      if (data.sonido && data.sonido !== "ninguno") playSound(data.sonido);
    };

    socket.off("broadcast_mensaje", handleBroadcast);
    socket.on("broadcast_mensaje", handleBroadcast);
    return () => {
      socket.off("broadcast_mensaje", handleBroadcast);
    };
  }, []);

  // ── Proteger rutas ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!user) return;
    const p = (user.perfil  || '').trim().toUpperCase();
    const e = (user.empresa || '').toUpperCase();

    // ATC trabaja exclusivamente en Indicadores y Backoffice; ANALISTA,
    // exclusivamente en Indicadores. Esto también bloquea URLs escritas a mano.
    const accesoEspecialBitrix = location.pathname === '/bitrix-live' && esJasimbana(user?.usuario || user?.username);
    if (!accesoEspecialBitrix && !rutaPermitidaPerfilRestringido(p, location.pathname, user?.usuario || user?.username)) {
      navigate(p === 'CONTABILIDAD' ? '/' : '/indicadores', { replace: true });
      return;
    }

    // ATC y ANALISTA usan una lista cerrada de rutas definida arriba. Una vez
    // validada la ruta no se deben volver a evaluar sus permisos individuales:
    // algunas cuentas conservan permisos antiguos/incompletos y eso provocaba
    // un ciclo /indicadores -> / -> /indicadores (parpadeo y salto vertical).
    if (PERFILES_MENU_RESTRINGIDO.has(p) && !accesoEspecialBitrix) return;

    if (RUTAS_PUBLICAS.includes(location.pathname)) return;
    if (location.pathname === RUTA_SOPORTE) return;
    if (location.pathname === RUTA_CARPETA_COMPARTIDA) return;

    const itemActual = ALL_MENU_ITEMS.find(m => !m.isSeparator && m.path === location.pathname);
    if (!itemActual) return;

    // Analista solo puede entrar a Comisiones; Gerencia y Administración
    // acceden al resto según la regla individual de cada opción.
    if (itemActual.group === 'administracion' && !puedeVerMenuAdministracion(p)) {
      navigate('/', { replace: true });
      return;
    }

    // Las cuentas TV conservan seguimiento, indicadores y llamadas.
    // tvnovo/tvvelsa además pueden abrir el reparto dedicado de su empresa.
    const perfilUpper = (user?.perfil || '').toUpperCase();
    const empresaUpper = (user?.empresa || '').toUpperCase();
    if (perfilUpper === 'TV' && location.pathname !== RUTA_NOVONET_ACCESS) {
      const allowedName = empresaUpper === 'NOVONET' ? 'Seguimiento NOVONET' : (empresaUpper === 'VELSA' ? 'Seguimiento VELSA' : (empresaUpper === 'SEMILLERO' ? 'Seguimiento SEMILLERO' : null));
      const rutaIndicadoresTV = empresaUpper === 'NOVONET' ? '/indicadores' : (empresaUpper === 'VELSA' ? '/indicadores-velsa' : null);
      const repartoTV = rutaRepartoTV(user?.usuario || user?.username);
      const rutaTV = repartoTV || rutaIndicadoresTV || (empresaUpper === 'SEMILLERO' ? '/seguimiento-semillero' : '/');
      const esRutaPermitida = itemActual.path === '/llamadas'
        || itemActual.path === repartoTV
        || itemActual.path === rutaIndicadoresTV
        || (itemActual.group === 'seguimiento' && itemActual.name === allowedName);
      if (!esRutaPermitida) {
        navigate(rutaTV, { replace: true });
      }
      return;
    }

    // Redes Agencia es visible para todas las variantes de GERENCIA/GERENTE,
    // incluso durante una sesión iniciada antes de actualizar los permisos.
    if (itemActual.path === '/redes-agencia' && esPerfilGerencia(p)) return;

    if (itemActual.accessCheck) {
      if (!itemActual.accessCheck(p, e, user?.usuario || user?.username)) navigate('/');
    } else if (itemActual.permiso) {
      if (tienePermisoCorporativo(p, itemActual.permiso)) return;
      if (permisos.length === 0) return; // permisos aún cargando
      if (!permisos.includes(itemActual.permiso)) navigate('/');
    }
  }, [location.pathname, permisos, user, navigate]);

  // ── Favoritos: suma una visita cada vez que el usuario entra a un módulo del menú ──
  const usuarioFavoritos = user?.usuario || user?.username || '';
  const [, setFavTick] = useState(0);
  useEffect(() => {
    if (!usuarioFavoritos) return;
    const esModulo = ALL_MENU_ITEMS.some(m => !m.isSeparator && !m.isGroup && m.path === location.pathname);
    if (esModulo) registrarVisita(usuarioFavoritos, location.pathname);
  }, [location.pathname, usuarioFavoritos]);
  useEffect(() => {
    const refrescar = () => setFavTick(t => t + 1);
    window.addEventListener(EVENTO_FAVORITOS, refrescar);
    return () => window.removeEventListener(EVENTO_FAVORITOS, refrescar);
  }, []);

  // ── Buscador del menú: texto, sugerencia seleccionada y atajo Ctrl + K ──
  const [busquedaMenu, setBusquedaMenu] = useState('');
  const [sugerenciaSel, setSugerenciaSel] = useState(0);
  const inputBusquedaRef = useRef(null);
  const enfocarBuscador = () => {
    setIsDesktopCollapsed(false);
    if (window.innerWidth < 768) setSidebarOpen(true);   // en celular abre el menú
    setTimeout(() => inputBusquedaRef.current?.focus(), 60);
  };
  useEffect(() => {
    const alPresionar = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        enfocarBuscador();
      }
    };
    window.addEventListener('keydown', alPresionar);
    return () => window.removeEventListener('keydown', alPresionar);
  }, []);

  const handleLogout = () => {
    if (socketSingleton) {
      socketSingleton.disconnect();
      socketSingleton = null;
    }
    localStorage.removeItem("token");
    localStorage.removeItem("userProfile");
    navigate("/login");
  };

  if (!user) return null;

  const passaAcceso = (item) => {
    const perfil = (user?.perfil || '').trim().toUpperCase();
    if (perfil === 'CAPACITACION_DE') {
      return !!item.path && RUTAS_CAPACITACION_DE.has(item.path);
    }
    if (item.path === '/bitrix-live' && esJasimbana(user?.usuario || user?.username)) return true;
    if (perfil === 'CONTABILIDAD') {
      return !!item.path && (RUTAS_CONTABILIDAD.has(item.path) || item.path === RUTA_SOPORTE);
    }
    if (item.path === RUTA_NOVONET_ACCESS) return true;
    if (item.path === RUTA_SOPORTE) return true;
    if (item.path === RUTA_CARPETA_COMPARTIDA) return true;
    if (item.group === 'administracion' && !puedeVerMenuAdministracion(perfil)) return false;
    if (PERFILES_MENU_RESTRINGIDO.has(perfil)) {
      if (perfil === 'ANALISTA') return !!item.path && rutaPermitidaAnalista(item.path, user?.usuario || user?.username);
      if (perfil === 'ATC') return !!item.path && rutaPermitidaAtc(item.path);
      // Para estos perfiles la lista es cerrada y no depende de permisos
      // individuales: deben ver todas las opciones del grupo Indicadores.
      if (item.isChild && item.group === 'indicadores') return true;
      return perfil === 'ATC' && item.path === '/vista-backoffice';
    }

    // El perfil TV ve indicadores/seguimiento/llamadas y, para las cuentas dedicadas, su reparto.
    const perfilUpper = (user?.perfil || '').toUpperCase();
    const empresaUpper = (user?.empresa || '').toUpperCase();
    if (perfilUpper === 'TV') {
      if (item.path === '/llamadas') return true;
      if (item.path === rutaRepartoTV(user?.usuario || user?.username)) return true;
      if (empresaUpper === 'NOVONET' && item.path === '/indicadores') return true;
      if (empresaUpper === 'VELSA' && item.path === '/indicadores-velsa') return true;
      if (item.group !== 'seguimiento') return false;
      if (empresaUpper === 'NOVONET') return item.name === 'Seguimiento NOVONET';
      if (empresaUpper === 'VELSA') return item.name === 'Seguimiento VELSA';
      return false; // other companies: no access
    }

    if (item.accessCheck) {
      const p = (user?.perfil  || '').toUpperCase();
      const e = (user?.empresa || '').toUpperCase();
      return item.accessCheck(p, e, user?.usuario || user?.username);
    }
    if (item.path === '/redes-agencia' && esPerfilGerencia(perfil)) return true;
    if (tienePermisoCorporativo(perfil, item.permiso)) return true;
    return !item.permiso || permisos.includes(item.permiso);
  };

  // Hijos visibles (para saber qué cabeceras de grupo deben mostrarse)
  const gruposConHijosVisibles = new Set(
    ALL_MENU_ITEMS.filter(i => i.isChild && passaAcceso(i)).map(i => i.group)
  );

  const menuItemsConTitulos = ALL_MENU_ITEMS.filter(item => {
    if (item.isSeparator) return true; // los títulos vacíos se quitan abajo
    if (item.isGroup) {
      if (item.accessCheck) {
        const p = (user?.perfil  || '').toUpperCase();
        const e = (user?.empresa || '').toUpperCase();
        if (!item.accessCheck(p, e, user?.usuario || user?.username)) return false;
      }
      return gruposConHijosVisibles.has(item.groupId);
    }
    return passaAcceso(item);
  }).map((item) => item.path === RUTA_NOVONET_ACCESS
    ? { ...item, name: ((user?.empresa || "").trim().toUpperCase() === "VELSA" || (user?.perfil || "").trim().toUpperCase() === "CAPACITACION_DE") ? "VELSA ACCESS" : "NOVONET ACCESS" }
    : item);

  // Quita el título de una categoría cuando el usuario no ve ningún módulo de ella.
  const menuItems = menuItemsConTitulos.filter((item, idx) => {
    if (!item.isSeparator) return true;
    const siguiente = menuItemsConTitulos[idx + 1];
    return !!siguiente && !siguiente.isSeparator;
  });

  // Solo ítems navegables (sin separadores) para búsqueda de título/icono
  const navItems = menuItems.filter(item => !item.isSeparator);

  // Los 6 módulos más visitados entre los que el usuario puede ver hoy (sin "Inicio").
  const favoritos = obtenerFavoritos(usuarioFavoritos, navItems.filter(i => !i.isGroup), 6);

  // ── Sugerencias del buscador ──
  // Salen de los mismos ítems que el usuario ya ve (respeta permisos). Incluye
  // los hijos de grupos cerrados y guarda su categoría y grupo para mostrarlos.
  const itemsBuscables = [];
  {
    let categoria = '';
    const nombreGrupo = {};
    for (const item of menuItems) {
      if (item.isSeparator) { categoria = item.label; continue; }
      if (item.isGroup) { nombreGrupo[item.groupId] = item.name.trim(); continue; }
      if (!item.path) continue;
      itemsBuscables.push({ ...item, categoria, grupo: item.group ? (nombreGrupo[item.group] || '') : '' });
    }
  }
  const consultaMenu = normalizarBusqueda(busquedaMenu.trim());
  const resultadosBusqueda = !consultaMenu ? [] : itemsBuscables
    .map((item) => {
      const nombre = normalizarBusqueda(item.name.trim());
      const extra = normalizarBusqueda(`${item.categoria} ${item.grupo}`);
      let puntaje = -1;
      if (nombre.startsWith(consultaMenu)) puntaje = 0;
      else if (nombre.split(/\s+/).some((pal) => pal.startsWith(consultaMenu))) puntaje = 1;
      else if (nombre.includes(consultaMenu)) puntaje = 2;
      else if (extra.includes(consultaMenu)) puntaje = 3;
      return { item, puntaje };
    })
    .filter((r) => r.puntaje >= 0)
    .sort((a, b) => a.puntaje - b.puntaje || a.item.name.trim().localeCompare(b.item.name.trim(), 'es'))
    .map((r) => r.item);
  const sugerencias = resultadosBusqueda.slice(0, MAX_SUGERENCIAS);
  const selActual = Math.min(sugerenciaSel, Math.max(sugerencias.length - 1, 0));

  const abrirSugerencia = (item) => {
    if (!item) return;
    navigate(item.path);
    setBusquedaMenu('');
    setSugerenciaSel(0);
    setSidebarOpen(false);
  };
  const teclaBuscador = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSugerenciaSel(Math.min(selActual + 1, sugerencias.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSugerenciaSel(Math.max(selActual - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); abrirSugerencia(sugerencias[selActual]); }
    else if (e.key === 'Escape') { e.preventDefault(); setBusquedaMenu(''); setSugerenciaSel(0); e.currentTarget.blur(); }
  };

  return (
    <>
      {broadcast && (
        <BroadcastOverlay mensaje={broadcast} onClose={() => setBroadcast(null)} />
      )}

      {/* ── Estilos del layout claro ── */}
      <style>{`
        .dl-sidebar-scrollbar::-webkit-scrollbar { width: 4px; }
        .dl-buscador::placeholder { color: #8a9bc2; }
        .dl-buscador:focus { background: rgba(255,255,255,.11) !important; border-color: rgba(96,165,250,.55) !important; }
        .dl-sidebar-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .dl-sidebar-scrollbar::-webkit-scrollbar-thumb { background: rgba(255,255,255,.12); border-radius: 99px; }
        .dl-sidebar-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,.22); }
        @keyframes dl-fadein { from { opacity: 0; transform: translateX(-8px); } to { opacity: 1; transform: translateX(0); } }
        .dl-nav-label { animation: dl-fadein .22s cubic-bezier(.16,1,.3,1) both; }
        .dl-nav-btn { transition: background .16s ease, color .16s ease, box-shadow .16s ease, transform .16s ease; }
        .dl-nav-btn:hover:not(.dl-active) { background: rgba(255,255,255,.06) !important; color: #ffffff !important; transform: translateX(2px); }
        .dl-active { background: rgba(59,130,246,.16) !important; color: #ffffff !important; border-left: 3px solid #60a5fa !important; box-shadow: none !important; }
        .dl-logout { transition: background .15s ease, border-color .15s ease, transform .15s ease; }
        .dl-logout:hover { background: rgba(239,68,68,.12) !important; border-color: rgba(252,165,165,.6) !important; transform: translateY(-1px); }
        @keyframes dl-logoshine { 0%,100%{opacity:.7} 50%{opacity:1} }
        .dl-header-shadow { box-shadow: 0 1px 0 #e8edf5, 0 4px 16px -4px rgba(15,23,42,.06) !important; }
        .dl-status-dot { animation: dl-pulse 2.4s ease-in-out infinite; }
        @keyframes dl-pulse { 0%,100% { box-shadow: 0 0 0 2.5px rgba(34,197,94,.22); } 50% { box-shadow: 0 0 0 4.5px rgba(34,197,94,.14); } }
      `}</style>

      {/* ── Fondo general claro ── */}
      <div className="fixed inset-0 flex overflow-hidden" style={{ background: oscuro ? "#0b1220" : "linear-gradient(160deg,#f8fafc 0%,#f1f5f9 100%)" }}>

        {/* Overlay mobile */}
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 z-20 md:hidden"
            style={{ background: "rgba(15,23,42,0.45)", backdropFilter: "blur(4px)" }}
          />
        )}

        {/* ════ SIDEBAR ════ */}
        <aside
          className={`fixed md:static inset-y-0 left-0 z-30 flex flex-col transition-all duration-300 ease-in-out
            ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}
            md:translate-x-0
            ${isDesktopCollapsed ? "md:w-20" : "md:w-64"}`}
          style={{
            background: "linear-gradient(180deg,#0f2147 0%,#0b1a38 100%)",
            borderRight: "1px solid rgba(255,255,255,.08)",
            boxShadow: "2px 0 16px rgba(30,58,138,0.06)",
          }}
        >
          {/* Botón colapsar */}
          <button
            onClick={() => setIsDesktopCollapsed(!isDesktopCollapsed)}
            className="hidden md:flex absolute -right-3.5 top-1/2 -translate-y-1/2 w-7 h-16 rounded-r-xl items-center justify-center z-50 transition-all group"
            style={{
              background: "#2563eb",
              border: "1px solid #1d4ed8",
              boxShadow: "3px 0 12px rgba(37,99,235,0.25)",
            }}
          >
            <div className={`transition-transform duration-300 ${isDesktopCollapsed ? "rotate-180" : ""}`}>
              <svg fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="white" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
            </div>
          </button>

          {/* Logo NOVO CORE ERP */}
          <div
            className="flex items-center overflow-hidden shrink-0"
            style={{
              padding: isDesktopCollapsed ? "1.1rem 0" : "1.1rem 1.25rem",
              justifyContent: isDesktopCollapsed ? "center" : "flex-start",
              borderBottom: "1px solid rgba(255,255,255,.08)",
              minHeight: 64,
              background: "transparent",
            }}
          >
            <div
              className="shrink-0 flex items-center justify-center rounded-xl"
              style={{
                width: 36, height: 36,
                background: "linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)",
                boxShadow: "0 4px 12px rgba(37,99,235,.35), 0 0 0 3px rgba(37,99,235,.10)",
                flexShrink: 0,
              }}
            >
              <svg width="18" height="15" viewBox="0 0 24 20" fill="none">
                <path d="M2 6Q12 0 22 6"    stroke="white" strokeWidth="2.5" strokeLinecap="round"/>
                <path d="M5 11Q12 5 19 11"  stroke="white" strokeWidth="2.5" strokeLinecap="round"/>
                <path d="M9 16Q12 13 15 16" stroke="white" strokeWidth="2.5" strokeLinecap="round"/>
                <circle cx="12" cy="19" r="2" fill="white"/>
              </svg>
            </div>
            {!isDesktopCollapsed && (
              <div className="dl-nav-label ml-3 overflow-hidden">
                <span className="font-black tracking-wide" style={{ fontSize: "1.05rem", color: "#f8fafc", whiteSpace: "nowrap" }}>
                  NOVO CORE <span style={{ background: "linear-gradient(90deg,#60a5fa,#a5b4fc)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>ERP</span>
                </span>
                <p style={{ fontSize: "0.6rem", color: "#8a9bc2", margin: 0, letterSpacing: ".12em", textTransform: "uppercase", fontWeight: 700 }}>Sistema de Gestión</p>
              </div>
            )}
          </div>

          {/* Buscador del menú (fijo arriba; Ctrl + K lo enfoca) */}
          <div className="shrink-0" style={{ padding: isDesktopCollapsed ? "0.75rem 0.5rem 0" : "0.75rem 0.75rem 0" }}>
            {isDesktopCollapsed ? (
              <button
                type="button"
                onClick={enfocarBuscador}
                title="Buscar módulo (Ctrl + K)"
                className="w-full flex items-center justify-center dl-nav-btn"
                style={{ borderRadius: 10, padding: "0.6rem 0", color: "#cbd5e1", background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.08)", cursor: "pointer" }}
              >
                <Search size={20} />
              </button>
            ) : (
              <div style={{ position: "relative" }}>
                <Search size={15} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "#8a9bc2", pointerEvents: "none" }} />
                <input
                  ref={inputBusquedaRef}
                  value={busquedaMenu}
                  onChange={(e) => { setBusquedaMenu(e.target.value); setSugerenciaSel(0); }}
                  onKeyDown={teclaBuscador}
                  placeholder="Buscar módulo…"
                  aria-label="Buscar módulo en el menú"
                  className="dl-buscador"
                  style={{
                    width: "100%", borderRadius: 10, padding: "0.5rem 2rem 0.5rem 2.1rem",
                    fontSize: "0.8rem", color: "#f8fafc", outline: "none",
                    background: "rgba(255,255,255,.07)", border: "1px solid rgba(255,255,255,.10)",
                  }}
                />
                {busquedaMenu ? (
                  <button
                    type="button"
                    onClick={() => { setBusquedaMenu(''); setSugerenciaSel(0); inputBusquedaRef.current?.focus(); }}
                    title="Limpiar búsqueda"
                    style={{ position: "absolute", right: 7, top: "50%", transform: "translateY(-50%)", color: "#8a9bc2", background: "transparent", border: "none", cursor: "pointer", display: "flex", padding: 2 }}
                  >
                    <X size={14} />
                  </button>
                ) : (
                  <span style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", fontSize: "0.58rem", color: "#7c8db5", border: "1px solid rgba(255,255,255,.12)", borderRadius: 5, padding: "1px 5px", pointerEvents: "none" }}>
                    Ctrl K
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Nav */}
          <nav
            className="flex-1 dl-sidebar-scrollbar overflow-y-auto"
            style={{ padding: isDesktopCollapsed ? "1rem 0.5rem" : "1rem 0.75rem" }}
          >
            {consultaMenu && !isDesktopCollapsed ? (
              <div>
                <p style={{ fontSize: "0.58rem", fontWeight: 800, color: "#7c8db5", textTransform: "uppercase", letterSpacing: "0.14em", padding: "0 0.5rem", marginBottom: "0.5rem" }}>
                  {resultadosBusqueda.length > 0 ? "Sugerencias" : "Sin resultados"}
                </p>
                {resultadosBusqueda.length === 0 && (
                  <p style={{ fontSize: "0.75rem", color: "#a3b1cc", padding: "0 0.5rem" }}>
                    No hay módulos que coincidan con “{busquedaMenu.trim()}”.
                  </p>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {sugerencias.map((item, idx) => {
                    const marcado = idx === selActual;
                    const detalle = [item.categoria, item.grupo].filter(Boolean).join(" · ");
                    return (
                      <button
                        key={`sug-${item.path}`}
                        onClick={() => abrirSugerencia(item)}
                        onMouseEnter={() => setSugerenciaSel(idx)}
                        className="w-full flex items-center dl-nav-btn"
                        style={{
                          borderRadius: 10, padding: "0.48rem 0.75rem", gap: 10, textAlign: "left",
                          borderLeft: marcado ? "3px solid #60a5fa" : "3px solid transparent",
                          color: marcado ? "#ffffff" : "#cbd5e1",
                          background: marcado ? "rgba(59,130,246,.16)" : "transparent",
                          cursor: "pointer",
                        }}
                      >
                        <IconoMenu emoji={item.icon} size={17} activo={marcado} />
                        <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                          <span className="truncate" style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                            <TextoResaltado texto={item.name} consulta={busquedaMenu} />
                          </span>
                          {detalle && (
                            <span className="truncate" style={{ fontSize: "0.65rem", color: "#7c8db5" }}>{detalle}</span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {resultadosBusqueda.length > sugerencias.length && (
                  <p style={{ fontSize: "0.65rem", color: "#7c8db5", padding: "0.5rem 0.5rem 0" }}>
                    +{resultadosBusqueda.length - sugerencias.length} más · sigue escribiendo para afinar
                  </p>
                )}
                <p style={{ fontSize: "0.6rem", color: "#5b6b91", padding: "0.75rem 0.5rem 0" }}>
                  ↑ ↓ para moverte · Enter para abrir · Esc para limpiar
                </p>
              </div>
            ) : (<>
            {/* ── Favoritos: 6 módulos más visitados por el usuario ── */}
            {favoritos.length > 0 && (
              <div style={{ marginBottom: "0.9rem" }}>
                {!isDesktopCollapsed && (
                  <p style={{ fontSize: "0.58rem", fontWeight: 800, color: "#7c8db5", textTransform: "uppercase", letterSpacing: "0.14em", padding: "0 0.5rem", marginBottom: "0.5rem" }}>
                    Favoritos
                  </p>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  {favoritos.map((item) => {
                    const isActive = location.pathname === item.path;
                    return (
                      <button
                        key={`fav-${item.path}`}
                        onClick={() => { navigate(item.path); setSidebarOpen(false); }}
                        title={isDesktopCollapsed ? item.name.trim() : undefined}
                        className={`w-full flex items-center dl-nav-btn ${isActive ? "dl-active" : ""}`}
                        style={{
                          borderRadius: 10,
                          padding: isDesktopCollapsed ? "0.6rem 0" : "0.52rem 0.75rem",
                          justifyContent: isDesktopCollapsed ? "center" : "flex-start",
                          gap: isDesktopCollapsed ? 0 : 10,
                          borderLeft: isActive ? "3px solid #60a5fa" : "3px solid transparent",
                          color: isActive ? "#ffffff" : "#cbd5e1",
                          fontWeight: isActive ? 700 : 500,
                          cursor: "pointer",
                          background: isActive ? "rgba(59,130,246,.16)" : "transparent",
                        }}
                      >
                        <IconoMenu emoji={item.icon} size={isDesktopCollapsed ? 22 : 17} activo={isActive} />
                        {!isDesktopCollapsed && (
                          <span className="dl-nav-label truncate" style={{ fontSize: "0.8rem", letterSpacing: ".01em" }}>
                            {item.name.trim()}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                <div style={{ height: 1, background: "rgba(255,255,255,.08)", margin: isDesktopCollapsed ? "10px 4px 0" : "10px 0.5rem 0" }} />
              </div>
            )}

            {/* El título "Navegación" se retiró: ahora cada categoría tiene su propio título. */}

            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              {menuItems.map((item) => {
                // Separador de sección
                if (item.isSeparator) {
                  if (isDesktopCollapsed) return (
                    <div key={item.name} style={{ height: 1, background: "rgba(255,255,255,.08)", margin: "6px 4px" }} />
                  );
                  return (
                    <div key={item.name} style={{
                      fontSize: "0.58rem", fontWeight: 800, color: "#7c8db5",
                      textTransform: "uppercase", letterSpacing: "0.14em",
                      padding: "0.85rem 0.5rem 0.3rem",
                    }}>
                      {item.label}
                    </div>
                  );
                }

                // ── Cabecera de grupo colapsable (ej. WaBot Masivos) ──
                if (item.isGroup) {
                  const groupOpen   = !!openGroups[item.groupId];
                  const groupActive = ALL_MENU_ITEMS.some(
                    i => i.group === item.groupId && i.path === location.pathname
                  );
                  return (
                    <button
                      key={item.name}
                      onClick={() => toggleGroup(item.groupId)}
                      className="w-full flex items-center dl-nav-btn"
                      style={{
                        borderRadius: 10,
                        padding: isDesktopCollapsed ? "0.6rem 0" : "0.52rem 0.75rem",
                        justifyContent: isDesktopCollapsed ? "center" : "flex-start",
                        gap: isDesktopCollapsed ? 0 : 10,
                        borderLeft: groupActive ? "3px solid #60a5fa" : "3px solid transparent",
                        color: groupActive ? "#ffffff" : "#cbd5e1",
                        fontWeight: 700,
                        cursor: "pointer",
                        background: groupActive ? "rgba(59,130,246,.16)" : "transparent",
                      }}
                    >
                      <IconoMenu emoji={item.icon} size={isDesktopCollapsed ? 22 : 17} activo={groupActive} />
                      {!isDesktopCollapsed && (
                        <>
                          <span className="dl-nav-label truncate" style={{ fontSize: "0.8rem", letterSpacing: ".01em" }}>
                            {item.name}
                          </span>
                          <span style={{ marginLeft: "auto", fontSize: "0.6rem", color: "#8a9bc2", flexShrink: 0 }}>
                            {groupOpen ? "▼" : "▶"}
                          </span>
                        </>
                      )}
                    </button>
                  );
                }

                // Hijos de un grupo cerrado: ocultos (salvo sidebar colapsado, donde se muestran como iconos)
                if (item.group && !openGroups[item.group] && !isDesktopCollapsed) return null;

                const isActive = location.pathname === item.path;
                const isChild  = item.isChild && !isDesktopCollapsed;
                return (
                  <button
                    key={item.name}
                    onClick={() => { navigate(item.path); setSidebarOpen(false); }}
                    className={`w-full flex items-center dl-nav-btn ${isActive ? "dl-active" : ""}`}
                    style={{
                      borderRadius: 10,
                      padding: isDesktopCollapsed ? "0.6rem 0" : isChild ? "0.42rem 0.75rem 0.42rem 1.75rem" : "0.52rem 0.75rem",
                      justifyContent: isDesktopCollapsed ? "center" : "flex-start",
                      gap: isDesktopCollapsed ? 0 : 10,
                      border: isActive ? "none" : "none",
                      borderLeft: isActive ? "3px solid #60a5fa" : "3px solid transparent",
                      color: isActive ? "#ffffff" : isChild ? "#a3b1cc" : "#cbd5e1",
                      fontWeight: isActive ? 700 : 500,
                      cursor: "pointer",
                      background: isActive ? "rgba(59,130,246,.16)" : "transparent",
                      fontSize: isChild ? "0.75rem" : undefined,
                    }}
                  >
                    {isChild && !isDesktopCollapsed && (
                      <span style={{ color: "#5b6b91", fontSize: "0.65rem", flexShrink: 0, marginRight: -4 }}>└</span>
                    )}
                    <IconoMenu emoji={item.icon} size={isDesktopCollapsed ? 22 : isChild ? 15 : 17} activo={isActive} />
                    {!isDesktopCollapsed && (
                      <span className="dl-nav-label truncate" style={{ fontSize: isChild ? "0.75rem" : "0.8rem", letterSpacing: ".01em" }}>
                        {item.name}
                      </span>
                    )}
                    {isActive && !isDesktopCollapsed && (
                      <div style={{ marginLeft: "auto", width: 5, height: 5, borderRadius: "50%", background: "#60a5fa", flexShrink: 0, boxShadow: "0 0 0 3px rgba(96,165,250,.20)" }} />
                    )}
                  </button>
                );
              })}
            </div>
            </>)}
          </nav>

          {/* Footer usuario */}
          <div
            style={{
              padding: isDesktopCollapsed ? "0.75rem 0.5rem" : "0.75rem 1rem",
              borderTop: "1px solid rgba(255,255,255,.08)",
              background: "linear-gradient(180deg,#0f2147 0%,#0b1a38 100%)",
            }}
          >
            <div
              style={{
                display: "flex", alignItems: "center",
                gap: isDesktopCollapsed ? 0 : 10,
                justifyContent: isDesktopCollapsed ? "center" : "flex-start",
                marginBottom: "0.6rem",
              }}
            >
              <div
                style={{
                  width: 34, height: 34, borderRadius: 10, flexShrink: 0,
                  background: "linear-gradient(135deg, #2563eb, #4f46e5)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontWeight: 900, color: "white", fontSize: "0.9rem",
                  boxShadow: "0 3px 10px rgba(37,99,235,.30)",
                  letterSpacing: "-.01em",
                }}
              >
                {user.usuario?.charAt(0).toUpperCase() || "U"}
              </div>
              {!isDesktopCollapsed && (
                <div className="dl-nav-label overflow-hidden flex-1">
                  <p style={{ fontSize: "0.78rem", fontWeight: 700, color: "#f8fafc", margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {user.usuario}
                  </p>
                  <p style={{ fontSize: "0.62rem", fontWeight: 600, margin: 0, whiteSpace: "nowrap",
                    background: "linear-gradient(90deg,#60a5fa,#a5b4fc)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
                    {user.perfil} · {user.empresa}
                  </p>
                </div>
              )}
            </div>
            <button
              onClick={handleLogout}
              className="dl-logout w-full flex items-center justify-center"
              style={{
                gap: 6, fontSize: "0.68rem", fontWeight: 700, color: "#fca5a5",
                background: "transparent", border: "1px solid rgba(252,165,165,.35)",
                borderRadius: 8, padding: "0.42rem", cursor: "pointer",
                textTransform: "uppercase", letterSpacing: "0.06em",
                transition: "background .15s ease",
              }}
            >
              <span style={{ fontSize: "0.85rem" }}>⏻</span>
              {!isDesktopCollapsed && <span>Desconectar</span>}
            </button>
          </div>
        </aside>

        {/* ════ MAIN CONTENT ════ */}
        <main className="flex-1 flex flex-col overflow-hidden w-full transition-all duration-300" style={{ minWidth: 0 }}>

          {/* Header */}
          <header
            className="shrink-0 flex items-center justify-between dl-header-shadow"
            style={{
              height: 60,
              padding: "0 1.5rem",
              background: oscuro ? "#0f1a2e" : "#e3ebf7",
              borderBottom: oscuro ? "1px solid #24324f" : "1px solid #c7d4ea",
            }}
          >
            <div className="flex items-center gap-3">
              {/* Hamburguesa mobile */}
              <button
                onClick={() => setSidebarOpen(true)}
                className="md:hidden flex items-center justify-center rounded-xl"
                style={{ width: 34, height: 34, background: oscuro ? "#1a2640" : "#f8fafc", border: oscuro ? "1px solid #2e3e60" : "1px solid #e2e8f0", cursor: "pointer" }}
              >
                <svg className="w-4 h-4" fill="none" stroke="#64748b" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>

              {location.pathname !== "/" && (
                <button
                  type="button"
                  onClick={() => window.history.length > 1 ? navigate(-1) : navigate("/")}
                  title="Regresar a la pantalla anterior"
                  aria-label="Regresar a la pantalla anterior"
                  className="flex items-center justify-center rounded-xl"
                  style={{
                    width: 34,
                    height: 34,
                    flexShrink: 0,
                    color: oscuro ? "#cbd5e1" : "#475569",
                    background: oscuro ? "#1a2640" : "#f8fafc",
                    border: oscuro ? "1px solid #2e3e60" : "1px solid #e2e8f0",
                    cursor: "pointer",
                  }}
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 18-6-6 6-6" />
                  </svg>
                </button>
              )}

              {/* Breadcrumb / título */}
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{
                  width: 28, height: 28, borderRadius: 8, flexShrink: 0,
                  background: "linear-gradient(135deg,#2563eb,#4f46e5)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: "0.9rem",
                }}>
                  {navItems.find(m => m.path === location.pathname)?.icon || "🏠"}
                </div>
                <div>
                  <h2 style={{ fontSize: "0.95rem", fontWeight: 800, color: oscuro ? "#e5e9f2" : "#0f172a", margin: 0, letterSpacing: ".01em", lineHeight: 1.2 }}>
                    {navItems.find(m => m.path === location.pathname)?.name || "Dashboard"}
                  </h2>
                  <p style={{ fontSize: "0.62rem", color: "#94a3b8", margin: 0, letterSpacing: ".08em", textTransform: "uppercase", fontWeight: 600 }}>
                    {new Date().toLocaleDateString("es-GT", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
                  </p>
                </div>
              </div>
            </div>

            {/* Lado derecho */}
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              {/* Modo oscuro / claro */}
              <button
                type="button"
                onClick={alternarOscuro}
                title={oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                aria-label={oscuro ? "Cambiar a modo claro" : "Cambiar a modo oscuro"}
                aria-pressed={oscuro}
                className="flex items-center justify-center rounded-xl"
                style={{
                  width: 34, height: 34, flexShrink: 0, cursor: "pointer",
                  background: oscuro ? "#1a2640" : "#f8fafc",
                  border: oscuro ? "1px solid #2e3e60" : "1px solid #e2e8f0",
                  color: oscuro ? "#fcd34d" : "#475569",
                }}
              >
                {oscuro ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
                  </svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                )}
              </button>
              <div style={{
                display: "flex", alignItems: "center", gap: 7,
                background: oscuro ? "#1a2640" : "#f8fafc", border: oscuro ? "1px solid #2e3e60" : "1px solid #e2e8f0",
                borderRadius: 99, padding: "4px 12px 4px 8px",
              }}>
                <div className="dl-status-dot" style={{ width: 7, height: 7, borderRadius: "50%", background: "#22c55e", flexShrink: 0 }} />
                <span style={{ fontSize: "0.72rem", fontWeight: 700, color: oscuro ? "#e5e9f2" : "#334155", letterSpacing: ".02em" }}>
                  {user.usuario}
                </span>
              </div>
            </div>
          </header>

          <div className="flex-1 overflow-auto" style={{ padding: "1.25rem 1.5rem" }}>
            <Outlet />
          </div>
        </main>
      </div>
    </>
  );
}
