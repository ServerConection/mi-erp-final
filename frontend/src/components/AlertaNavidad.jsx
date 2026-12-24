// src/components/AlertaNavidad.jsx
// Saludo navideño en pantalla completa: cada 15 minutos, 10 segundos, según empresa.
// Solo aparece entre INICIO y FIN (hora de Ecuador).
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

const INTERVALO_MS = 15 * 60 * 1000;
const DURACION_MS  = 10 * 1000;
const PRIMERA_MS   = 5 * 1000;
const QUIETO_MS    = 10 * 1000;     // tiempo sin teclado ni clics antes de mostrarla
const INICIO       = Date.parse("2026-12-24T12:30:00-05:00");
const FIN          = Date.parse("2026-12-25T00:00:00-05:00");
const CLAVE_ULTIMA = "novo_erp_navidad_ultima"; // para que recargar (F5) no la repita

// Pantallas donde se atiende a clientes: aquí nunca aparece.
const RUTAS_EXCLUIDAS = ["/login", "/embed", "/whatsapp/inbox", "/whatsapp/llamadas", "/llamadas", "/automarcador"];

const MENSAJES = {
  NOVONET: { nombre: "NOVONET", color: "#38bdf8", texto: "Gracias por ser parte de esta familia. Que la paz y la alegría llenen tu hogar." },
  VELSA:   { nombre: "VELSA",   color: "#c084fc", texto: "Gracias por tu esfuerzo de cada día. Que nunca falten la salud y la alegría en tu hogar." },
};

const ultimaVez = () => {
  try { return Number(localStorage.getItem(CLAVE_ULTIMA)) || 0; } catch { return 0; }
};

const empresaSesion = () => {
  try {
    if (!localStorage.getItem("token")) return "";
    return String(JSON.parse(localStorage.getItem("userProfile") || "{}").empresa || "").trim().toUpperCase();
  } catch { return ""; }
};

export function PantallaNavidad({ empresa, onClose, gif = "/navidad.gif" }) {
  const ref = useRef(null);
  const m = MENSAJES[empresa];

  useEffect(() => {
    // popover: queda por encima incluso si un reporte está en pantalla completa,
    // y no le quita el cursor al campo donde la persona estaba.
    try { ref.current?.showPopover?.(); } catch { /* navegador antiguo: queda position:fixed */ }
    const fin = window.setTimeout(onClose, DURACION_MS);
    const tecla = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", tecla);
    return () => { window.clearTimeout(fin); window.removeEventListener("keydown", tecla); };
  }, [onClose]);

  if (!m) return null;
  return (
    <div ref={ref} popover="manual" className="nav-alerta" role="status" style={{ "--acento": m.color }}>
      <div className="nav-nieve" aria-hidden="true">
        {Array.from({ length: 40 }, (_, i) => (
          <i key={i} style={{ left: `${(i * 37) % 100}%`, width: 4 + (i % 4) * 2, height: 4 + (i % 4) * 2,
            animationDuration: `${6 + (i % 5)}s`, animationDelay: `${-((i * 1.7) % 10)}s` }} />
        ))}
      </div>
      <div className="nav-centro">
        <img src={gif} alt="" />
        <div className="nav-textos">
          <p className="nav-empresa">{m.nombre} te desea</p>
          <h2>Feliz Navidad y próspero Año Nuevo</h2>
          <p className="nav-mensaje">{m.texto}</p>
        </div>
      </div>
      <button type="button" onClick={onClose}>Cerrar ✕</button>
      <div className="nav-barra" />
      <style>{`
        .nav-alerta { position: fixed; inset: 0; z-index: 10050; width: 100vw; height: 100vh; max-width: none; max-height: none;
          margin: 0; padding: 0; border: 0; overflow: hidden; background: #081b37; color: #fff; animation: nav-entra .5s ease-out; }
        .nav-centro { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
          gap: 4vw; padding: 64px 5vw; box-sizing: border-box; }
        .nav-centro img { width: min(42vw, 74vh); height: auto; flex: none; }
        .nav-textos { max-width: 620px; }
        .nav-textos p, .nav-textos h2 { margin: 0; }
        .nav-empresa { color: var(--acento); font-weight: 800; font-size: clamp(20px, 2.4vw, 38px); }
        .nav-textos h2 { font-family: Georgia, "Times New Roman", serif; font-weight: 700; color: #fff;
          font-size: clamp(34px, 5vw, 80px); line-height: 1.08; margin: .25em 0 .4em; text-wrap: balance; }
        .nav-mensaje { font-size: clamp(16px, 1.6vw, 26px); line-height: 1.5; color: #dbe7f5; }
        .nav-alerta button { position: absolute; top: 20px; right: 20px; padding: 10px 18px; border-radius: 999px; cursor: pointer;
          background: #1d3557; color: #fff; border: 1px solid #5b7596; font-size: 15px; font-weight: 700; }
        .nav-alerta button:focus-visible { outline: 3px solid var(--acento); outline-offset: 2px; }
        .nav-barra { position: absolute; left: 0; right: 0; bottom: 0; height: 6px; background: var(--acento);
          transform-origin: left; animation: nav-tiempo ${DURACION_MS}ms linear forwards; }
        .nav-nieve i { position: absolute; top: -12px; border-radius: 50%; background: #fff; opacity: .55; animation: nav-cae linear infinite; }
        @keyframes nav-cae { to { transform: translate(30px, 104vh); } }
        @keyframes nav-tiempo { to { transform: scaleX(0); } }
        @keyframes nav-entra { from { opacity: 0; } }
        @media (max-width: 760px), (orientation: portrait) {
          .nav-centro { flex-direction: column; gap: 12px; text-align: center; }
          .nav-centro img { width: min(78vw, 44vh); }
        }
        @media (prefers-reduced-motion: reduce) { .nav-nieve { display: none; } .nav-alerta { animation: none; } }
        @media print { .nav-alerta { display: none !important; } }
      `}</style>
    </div>
  );
}

export default function AlertaNavidad() {
  const { pathname } = useLocation();
  const ruta = useRef(pathname);
  const [empresa, setEmpresa] = useState("");
  const cerrar = useCallback(() => setEmpresa(""), []);

  useEffect(() => {
    ruta.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let ultimaAccion = 0;
    const cargada = Date.now();
    const actividad = () => { ultimaAccion = Date.now(); };
    const eventos = ["keydown", "pointerdown"];
    eventos.forEach((e) => window.addEventListener(e, actividad, true));

    const reloj = window.setInterval(() => {
      const ahora = Date.now();
      if (ahora < INICIO || ahora >= FIN || ahora - cargada < PRIMERA_MS || document.hidden) return;
      if (ahora - ultimaVez() < INTERVALO_MS) return;
      if (RUTAS_EXCLUIDAS.some((r) => ruta.current === r || ruta.current.startsWith(`${r}/`))) return;
      if (ahora - ultimaAccion < QUIETO_MS) return; // está trabajando: espera a que haga una pausa
      const emp = empresaSesion();
      if (!MENSAJES[emp]) return;
      try { localStorage.setItem(CLAVE_ULTIMA, String(ahora)); } catch { return; }
      setEmpresa(emp);
    }, 1000);

    return () => {
      window.clearInterval(reloj);
      eventos.forEach((e) => window.removeEventListener(e, actividad, true));
    };
  }, []);

  return empresa ? <PantallaNavidad empresa={empresa} onClose={cerrar} /> : null;
}
