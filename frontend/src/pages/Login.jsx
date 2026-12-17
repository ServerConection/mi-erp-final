import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Guirnalda, Nieve, EscenaAvatar, RegaloPapaNoel, esTemporadaNavidad } from "./login/LoginEscena";
import { MOSTRAR_LEGAL, VERSION_LEGAL, TERMINOS, POLITICA_DATOS, aceptacionGuardada, guardarAceptacion } from "./login/legal";
import "./login/Login.css";

const API = "https://erp-backend-v1-qhk2.onrender.com";
// OTP desactivado temporalmente — login directo

// La decoración está diseñada para 1600×900; se escala con la ventana.
function useEscala() {
  const calc = () => Math.min(1.15, window.innerWidth / 1600, window.innerHeight / 900);
  const [e, setE] = useState(calc);
  useEffect(() => {
    const f = () => setE(calc());
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return e;
}

const Spinner = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
    style={{ animation: "lxSpin 0.8s linear infinite" }}>
    <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
  </svg>
);

function ModalLegal({ doc, onClose }) {
  useEffect(() => {
    const f = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div className="lx-modal-fondo" onClick={onClose}>
      <div className="lx-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="lx-modal-cab">
          <div>
            <h3>{doc.titulo}</h3>
            <span>Versión {VERSION_LEGAL}</span>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="lx-modal-cuerpo">
          {doc.secciones.map(([t, p]) => (
            <section key={t}><h4>{t}</h4><p>{p}</p></section>
          ))}
        </div>
        <div className="lx-modal-pie">
          <button type="button" className="lx-btn" onClick={onClose}>Entendido</button>
        </div>
      </div>
    </div>
  );
}

export default function Login() {
  const navigate = useNavigate();
  const navegarSegunPerfil = (user) => {
    const perfil = (user?.perfil || '').trim().toUpperCase();
    if (perfil === 'ATC') return '/';
    if (perfil === 'ANALISTA') return '/indicadores';
    if (perfil !== 'TV') return '/';
    const usuario = String(user?.usuario || user?.username || '').trim().toLowerCase();
    if (usuario === 'tvnovo') return '/gestionables-asesores';
    if (usuario === 'tvvelsa') return '/gestionables-velsa';
    const empresa = (user?.empresa || '').toUpperCase();
    if (empresa === 'VELSA') return '/seguimiento-velsa';
    if (empresa === 'SEMILLERO') return '/seguimiento-semillero';
    return '/seguimiento-ventas';
  };

  const [paso, setPaso]               = useState(1);
  const [formData, setFormData]       = useState({ usuario: "", contraseña: "" });
  const [otp, setOtp]                 = useState("");
  const [usuarioId, setUsuarioId]     = useState(null);
  const [usuarioLogin, setUsuarioLogin] = useState("");
  const [loading, setLoading]         = useState(false);
  // Si llegamos aquí por token vencido, mostrar el motivo en vez de una
  // pantalla de login sin contexto. Lo deja utils/sesion.js.
  const [error, setError]             = useState(() => {
    try {
      const m = sessionStorage.getItem('__motivo_logout__');
      if (m) { sessionStorage.removeItem('__motivo_logout__'); return m; }
    } catch (_) { /* modo privado */ }
    return "";
  });
  const [showPass, setShowPass]       = useState(false);
  const yaAcepto                      = aceptacionGuardada();
  const [aceptaTerminos, setAceptaTerminos] = useState(yaAcepto);
  const [aceptaDatos, setAceptaDatos] = useState(yaAcepto);
  const [docLegal, setDocLegal]       = useState(null);
  const navidad                       = esTemporadaNavidad();
  const escala                        = useEscala();

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  // ─── PASO 1: Login → solicitar OTP ──────────────────────────────────────────
  const handleLogin = async (e) => {
    e.preventDefault();
    if (MOSTRAR_LEGAL && (!aceptaTerminos || !aceptaDatos)) {
      setError("Debes aceptar los Términos y condiciones y la Política de tratamiento de datos.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API}/api/otp/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario: formData.usuario, password: formData.contraseña, ...(MOSTRAR_LEGAL ? { version_legal: VERSION_LEGAL } : {}) }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Credenciales inválidas."); return; }
      if (MOSTRAR_LEGAL) guardarAceptacion(formData.usuario);
      // Bypass temporal: el backend devuelve token directo sin OTP
      if (data.bypass && data.token) {
        localStorage.setItem("token", data.token);
        localStorage.setItem("userProfile", JSON.stringify(data.user));
        navigate(navegarSegunPerfil(data.user));
        return;
      }
      setUsuarioId(data.usuario_id);
      setUsuarioLogin(data.usuario || formData.usuario);
      setPaso(2);
    } catch {
      setError("Error de conexión con el servidor.");
    } finally {
      setLoading(false);
    }
  };

  // ─── PASO 2: Verificar OTP ───────────────────────────────────────────────────
  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API}/api/otp/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario_id: usuarioId, usuario: usuarioLogin, otp: otp.trim() }),
      });
      const data = await res.json();
      if (!data.success) { setError(data.error || "Código incorrecto o expirado."); return; }
      localStorage.setItem("token", data.token);
      localStorage.setItem("userProfile", JSON.stringify(data.user));
      navigate(navegarSegunPerfil(data.user));
    } catch {
      setError("Error de conexión con el servidor.");
    } finally {
      setLoading(false);
    }
  };

  const anioSig = new Date().getMonth() === 0 ? new Date().getFullYear() : new Date().getFullYear() + 1;
  const legalOk = !MOSTRAR_LEGAL || (aceptaTerminos && aceptaDatos);

  return (
    <div className={`lx ${navidad ? "lx-navidad" : ""}`} style={{ "--esc": escala }}>
      <Nieve />
      {navidad && <Guirnalda />}
      <EscenaAvatar navidad={navidad} />

      <div className="lx-escena-der" aria-hidden="true">
        <div className="lx-msg">
          {navidad ? (
            <>
              <div className="lx-t0">✦ FELICES FIESTAS ✦</div>
              <div className="lx-t1">Este año<br />crecimos <span>juntos</span></div>
              <div className="lx-t2">Gracias por cada lead, cada venta y cada meta de este {anioSig - 1}. ¡Feliz Navidad y próspero {anioSig}!</div>
            </>
          ) : (
            <>
              <div className="lx-t0">✦ BIENVENIDO ✦</div>
              <div className="lx-t1">Todo tu trabajo<br />en un <span>solo lugar</span></div>
              <div className="lx-t2">Indicadores, ventas, WhatsApp y equipo, conectados.</div>
            </>
          )}
        </div>
        {navidad && <RegaloPapaNoel />}
      </div>

      <main className="lx-centro">
        <div className="lx-card">
          <div className="lx-logo">
            <div className="lx-n">N</div>
            <div>
              <div className="lx-marca">NOVO CORE <b>ERP</b></div>
              <div className="lx-lema">NOVONET · VELSA</div>
            </div>
          </div>

          <h1 className="lx-h">
            {paso === 1 ? (navidad ? "¡Felices fiestas!" : "Bienvenido de vuelta") : "Verificación OTP"}
          </h1>
          <p className="lx-sub">
            {paso === 1 ? "Ingresa tus credenciales para continuar" : "Revisa tu correo e ingresa el código de 6 dígitos"}
          </p>

          {error && <div className="lx-error">⚠ {error}</div>}

          {paso === 1 && (
            <form onSubmit={handleLogin}>
              <label className="lx-label" htmlFor="lx-usuario">Usuario</label>
              <input id="lx-usuario" type="text" name="usuario" className="lx-input"
                onChange={handleChange} placeholder="Usuario o correo electrónico"
                autoComplete="username" required />

              <label className="lx-label" htmlFor="lx-pass">Contraseña</label>
              <div className="lx-wrap">
                <input id="lx-pass" type={showPass ? "text" : "password"} name="contraseña"
                  className="lx-input" onChange={handleChange} placeholder="Contraseña"
                  autoComplete="current-password" required />
                <button type="button" className="lx-ojo" onClick={() => setShowPass(!showPass)}
                  aria-label="Mostrar u ocultar contraseña">
                  {showPass ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                      <line x1="1" y1="1" x2="23" y2="23"/>
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
                    </svg>
                  )}
                </button>
              </div>

              <div className="lx-fila">
                <label className="lx-check"><input type="checkbox" />Recordarme</label>
                <button type="button" className="lx-link">¿Olvidaste tu contraseña?</button>
              </div>

              {MOSTRAR_LEGAL && (
              <div className="lx-legal">
                <label className="lx-check">
                  <input type="checkbox" checked={aceptaTerminos} onChange={(e) => setAceptaTerminos(e.target.checked)} />
                  <span>Acepto los <button type="button" className="lx-link" onClick={() => setDocLegal(TERMINOS)}>Términos y condiciones de uso</button></span>
                </label>
                <label className="lx-check">
                  <input type="checkbox" checked={aceptaDatos} onChange={(e) => setAceptaDatos(e.target.checked)} />
                  <span>Acepto la <button type="button" className="lx-link" onClick={() => setDocLegal(POLITICA_DATOS)}>Política de tratamiento de datos</button></span>
                </label>
                {!legalOk && <div className="lx-nota">Debes aceptar ambos para ingresar.</div>}
              </div>
              )}

              <button type="submit" className="lx-btn" disabled={loading || !legalOk}>
                {loading ? <span className="lx-cargando"><Spinner />Verificando…</span> : "→ Iniciar sesión"}
              </button>
            </form>
          )}

          {paso === 2 && (
            <form onSubmit={handleVerifyOtp}>
              <label className="lx-label" htmlFor="lx-otp">Código OTP</label>
              <input id="lx-otp" type="text" inputMode="numeric" maxLength={6} value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                className="lx-input lx-otp" placeholder="000000" autoComplete="one-time-code" required />
              <button type="submit" className="lx-btn" style={{ marginTop: 16 }} disabled={loading || otp.length < 6}>
                {loading ? <span className="lx-cargando"><Spinner />Verificando…</span> : "✓ Confirmar código"}
              </button>
              <div style={{ textAlign: "center", marginTop: 12 }}>
                <button type="button" className="lx-link"
                  onClick={() => { setPaso(1); setError(""); setOtp(""); setUsuarioId(null); }}>
                  ← Volver al inicio
                </button>
              </div>
            </form>
          )}

          <div className="lx-pie">© {new Date().getFullYear()} · Acceso restringido</div>
        </div>
      </main>

      {docLegal && <ModalLegal doc={docLegal} onClose={() => setDocLegal(null)} />}
    </div>
  );
}
