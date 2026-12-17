/* Escena decorativa del login: árbol de luces, avatar, regalo animado con
   Papá Noel, guirnalda y nieve. Solo decoración (aria-hidden). */

// Navidad: del 1 de diciembre al 6 de enero
export function esTemporadaNavidad(fecha = new Date()) {
  const m = fecha.getMonth(), d = fecha.getDate();
  return m === 11 || (m === 0 && d <= 6);
}

const ARBOL = [[235, 96, "#22c55e"], [265, 100, "#facc15"], [220, 140, "#ef4444"], [250, 140, "#22c55e"], [280, 135, "#60a5fa"], [204, 184, "#60a5fa"], [235, 176, "#22c55e"], [265, 181, "#38bdf8"], [296, 182, "#60a5fa"], [188, 221, "#38bdf8"], [219, 222, "#22c55e"], [250, 225, "#38bdf8"], [281, 228, "#facc15"], [312, 219, "#facc15"], [173, 270, "#ef4444"], [204, 263, "#facc15"], [235, 262, "#ef4444"], [265, 263, "#22c55e"], [296, 262, "#38bdf8"], [327, 264, "#facc15"], [158, 310, "#60a5fa"], [188, 312, "#facc15"], [219, 307, "#22c55e"], [250, 312, "#38bdf8"], [281, 306, "#22c55e"], [312, 308, "#22c55e"], [342, 306, "#60a5fa"], [142, 356, "#38bdf8"], [173, 356, "#facc15"], [204, 351, "#facc15"], [235, 350, "#ef4444"], [265, 354, "#60a5fa"], [296, 353, "#ef4444"], [327, 356, "#facc15"], [358, 353, "#facc15"], [126, 397, "#facc15"], [157, 391, "#ef4444"], [188, 393, "#38bdf8"], [219, 391, "#facc15"], [250, 392, "#facc15"], [281, 400, "#60a5fa"], [312, 394, "#60a5fa"], [343, 400, "#60a5fa"], [374, 399, "#ef4444"], [111, 435, "#60a5fa"], [142, 444, "#22c55e"], [173, 444, "#22c55e"], [204, 439, "#ef4444"], [235, 443, "#ef4444"], [265, 437, "#ef4444"], [296, 436, "#38bdf8"], [327, 436, "#38bdf8"], [358, 439, "#facc15"], [389, 444, "#22c55e"], [96, 487, "#38bdf8"], [126, 487, "#60a5fa"], [157, 483, "#22c55e"], [188, 486, "#22c55e"], [219, 482, "#38bdf8"], [250, 485, "#facc15"], [281, 487, "#facc15"], [312, 480, "#22c55e"], [343, 485, "#22c55e"], [374, 484, "#38bdf8"], [404, 484, "#facc15"], [80, 524, "#38bdf8"], [111, 524, "#38bdf8"], [142, 520, "#ef4444"], [173, 523, "#facc15"], [204, 526, "#22c55e"], [235, 525, "#38bdf8"], [265, 522, "#22c55e"], [296, 520, "#facc15"], [327, 522, "#ef4444"], [358, 527, "#60a5fa"], [389, 523, "#38bdf8"], [420, 522, "#ef4444"], [64, 572, "#ef4444"], [95, 570, "#facc15"], [126, 570, "#60a5fa"], [157, 565, "#ef4444"], [188, 572, "#60a5fa"], [219, 565, "#ef4444"], [250, 569, "#38bdf8"], [281, 563, "#22c55e"], [312, 572, "#ef4444"], [343, 573, "#ef4444"], [374, 572, "#22c55e"], [405, 567, "#facc15"], [436, 565, "#facc15"], [49, 608, "#22c55e"], [80, 612, "#38bdf8"], [111, 608, "#38bdf8"], [142, 616, "#38bdf8"], [173, 608, "#facc15"], [204, 607, "#38bdf8"], [235, 608, "#ef4444"], [265, 614, "#ef4444"], [296, 612, "#ef4444"], [327, 609, "#facc15"], [358, 608, "#60a5fa"], [389, 608, "#22c55e"], [420, 609, "#facc15"], [451, 606, "#60a5fa"], [34, 657, "#60a5fa"], [64, 649, "#38bdf8"], [95, 656, "#facc15"], [126, 655, "#38bdf8"], [157, 651, "#60a5fa"], [188, 653, "#22c55e"], [219, 654, "#60a5fa"], [250, 652, "#38bdf8"], [281, 651, "#facc15"], [312, 653, "#ef4444"], [343, 657, "#60a5fa"], [374, 658, "#facc15"], [405, 657, "#38bdf8"], [436, 649, "#60a5fa"], [466, 658, "#60a5fa"], [18, 700, "#ef4444"], [49, 696, "#ef4444"], [80, 700, "#60a5fa"], [111, 695, "#60a5fa"], [142, 701, "#38bdf8"], [173, 695, "#ef4444"], [204, 693, "#ef4444"], [235, 702, "#ef4444"], [265, 693, "#facc15"], [296, 702, "#38bdf8"], [327, 702, "#38bdf8"], [358, 700, "#facc15"], [389, 692, "#60a5fa"], [420, 699, "#facc15"], [451, 700, "#60a5fa"], [482, 698, "#facc15"]];

const COLORES = ["#ef4444", "#22c55e", "#facc15", "#3b82f6", "#22c55e", "#facc15", "#ef4444", "#38bdf8"];

// Números pseudoaleatorios fijos para que la nieve no cambie en cada render
function aleatorio(semilla) {
  let s = semilla;
  return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
}
const rnd = aleatorio(7);
const NIEVE = Array.from({ length: 90 }, () => ({
  x: rnd() * 100, y: rnd() * 100, t: 1 + Math.round(rnd() * 2), o: 0.25 + rnd() * 0.5,
}));
const LUCES = Array.from({ length: 28 }, (_, i) => ({
  x: (i + 0.4) / 28 * 100,
  y: 10 + Math.abs(Math.sin(((i + 0.4) / 28) * Math.PI * 4)) * 22,
  c: COLORES[i % COLORES.length],
}));

const GORRO = `<defs> <linearGradient id="lxRojo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f54848"/><stop offset=".5" stop-color="#d11a1a"/><stop offset="1" stop-color="#8a0c0c"/></linearGradient> <linearGradient id="lxRojo2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#b51414"/><stop offset="1" stop-color="#7a0a0a"/></linearGradient> <radialGradient id="lxFur" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset=".65" stop-color="#eef2f7"/><stop offset="1" stop-color="#b9c3d1"/></radialGradient> <linearGradient id="lxBrillo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".32"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient> </defs> <path d="M28 176 C 40 100, 105 40, 185 28 C 225 22, 262 40, 278 72 L 270 176 Z" fill="url(#lxRojo)"/> <path d="M232 34 C 275 30, 312 62, 322 104 C 330 140, 326 168, 318 192 C 306 168, 294 140, 270 120 C 262 112, 258 104, 256 96 Z" fill="url(#lxRojo2)"/> <path d="M64 128 C 88 78, 135 50, 185 44 C 148 64, 112 92, 92 132 Z" fill="url(#lxBrillo)"/> <circle cx="21.0" cy="178.3" r="16.5" fill="url(#lxFur)"/><circle cx="31.9" cy="176.9" r="15.3" fill="url(#lxFur)"/><circle cx="39.0" cy="176.4" r="16.0" fill="url(#lxFur)"/><circle cx="49.4" cy="175.5" r="16.9" fill="url(#lxFur)"/><circle cx="61.3" cy="170.7" r="17.6" fill="url(#lxFur)"/><circle cx="68.0" cy="170.0" r="18.5" fill="url(#lxFur)"/><circle cx="79.0" cy="169.1" r="17.7" fill="url(#lxFur)"/><circle cx="86.6" cy="167.8" r="17.4" fill="url(#lxFur)"/><circle cx="97.1" cy="162.2" r="18.5" fill="url(#lxFur)"/><circle cx="107.2" cy="165.2" r="18.5" fill="url(#lxFur)"/><circle cx="117.7" cy="165.4" r="16.6" fill="url(#lxFur)"/><circle cx="127.5" cy="161.8" r="18.7" fill="url(#lxFur)"/><circle cx="137.3" cy="159.1" r="15.5" fill="url(#lxFur)"/><circle cx="144.1" cy="163.9" r="16.7" fill="url(#lxFur)"/><circle cx="155.2" cy="159.7" r="17.0" fill="url(#lxFur)"/><circle cx="163.8" cy="160.0" r="17.3" fill="url(#lxFur)"/><circle cx="174.0" cy="163.5" r="17.7" fill="url(#lxFur)"/><circle cx="184.9" cy="163.5" r="19.0" fill="url(#lxFur)"/><circle cx="193.4" cy="159.9" r="18.4" fill="url(#lxFur)"/><circle cx="204.0" cy="165.0" r="17.3" fill="url(#lxFur)"/><circle cx="212.5" cy="161.6" r="18.3" fill="url(#lxFur)"/><circle cx="221.4" cy="163.0" r="15.3" fill="url(#lxFur)"/><circle cx="232.0" cy="168.4" r="15.4" fill="url(#lxFur)"/><circle cx="241.3" cy="166.1" r="15.6" fill="url(#lxFur)"/><circle cx="248.7" cy="169.5" r="18.5" fill="url(#lxFur)"/><circle cx="257.2" cy="169.9" r="15.2" fill="url(#lxFur)"/><circle cx="269.4" cy="169.6" r="18.5" fill="url(#lxFur)"/><circle cx="279.9" cy="172.0" r="19.0" fill="url(#lxFur)"/><circle cx="313.1" cy="189.0" r="12.0" fill="url(#lxFur)"/><circle cx="305.8" cy="192.1" r="11.0" fill="url(#lxFur)"/><circle cx="320.9" cy="191.1" r="9.2" fill="url(#lxFur)"/><circle cx="327.6" cy="195.2" r="13.8" fill="url(#lxFur)"/><circle cx="328.3" cy="196.8" r="11.3" fill="url(#lxFur)"/><circle cx="318.5" cy="203.7" r="12.0" fill="url(#lxFur)"/><circle cx="319.5" cy="203.1" r="13.7" fill="url(#lxFur)"/><circle cx="318.2" cy="198.2" r="12.6" fill="url(#lxFur)"/><circle cx="311.2" cy="194.8" r="13.9" fill="url(#lxFur)"/><circle cx="318.5" cy="201.3" r="9.1" fill="url(#lxFur)"/><circle cx="315.8" cy="202.1" r="9.1" fill="url(#lxFur)"/><circle cx="321.0" cy="203.4" r="9.3" fill="url(#lxFur)"/><circle cx="321.3" cy="199.1" r="12.4" fill="url(#lxFur)"/><circle cx="314.2" cy="205.4" r="12.7" fill="url(#lxFur)"/><circle cx="305.6" cy="188.6" r="12.4" fill="url(#lxFur)"/><circle cx="330.0" cy="193.5" r="11.3" fill="url(#lxFur)"/>`;

export function Guirnalda() {
  return (
    <div className="lx-guirnalda" aria-hidden="true">
      <svg className="lx-cable" viewBox="0 0 1600 60" preserveAspectRatio="none">
        <path d="M0 6 Q 200 58 400 6 Q 600 58 800 6 Q 1000 58 1200 6 Q 1400 58 1600 6"
          stroke="#0a1430" strokeWidth="2.5" fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      {LUCES.map((l, i) => (
        <i key={i} className="lx-luz" style={{
          left: `${l.x}%`, top: `${l.y}px`, background: l.c,
          boxShadow: `0 0 12px 3px ${l.c}aa`, animationDelay: `${(i % 4) * 0.45}s`,
        }} />
      ))}
    </div>
  );
}

export function Nieve() {
  return (
    <div className="lx-nieve" aria-hidden="true">
      {NIEVE.map((n, i) => (
        <i key={i} style={{ left: `${n.x}%`, top: `${n.y}%`, width: n.t, height: n.t, opacity: n.o }} />
      ))}
    </div>
  );
}

export function EscenaAvatar({ navidad }) {
  return (
    <div className="lx-escena-izq" aria-hidden="true">
      {navidad && (
        <div className="lx-arbol">
          <div className="lx-estrella">★</div>
          {ARBOL.map(([x, y, c], i) => (
            <i key={i} className="lx-nd" style={{
              left: x, top: y, background: c, boxShadow: `0 0 10px 2px ${c}99`,
              animationDelay: `${(i % 5) * 0.4}s`,
            }} />
          ))}
        </div>
      )}
      <div className="lx-avatar">
        <img src="/login-avatar.webp" alt="" draggable="false" />
        {navidad && (
          <svg className="lx-gorro" viewBox="0 0 350 240" dangerouslySetInnerHTML={{ __html: GORRO }} />
        )}
      </div>
      <div className="lx-burbuja">
        {navidad
          ? <>¡Ho, ho, ho! Ingresa y vamos<br />por más metas este {new Date().getMonth() === 0 ? new Date().getFullYear() : new Date().getFullYear() + 1} 🎄</>
          : <>¡Hola! Ingresa y vamos<br />por las metas de hoy 🚀</>}
      </div>
    </div>
  );
}

export function RegaloPapaNoel() {
  return (
    <div className="lx-regalo" aria-hidden="true">
      <svg width="300" height="300" viewBox="0 0 300 300">
        <defs>
          <linearGradient id="lxCj" x1="0" x2="1"><stop offset="0" stopColor="#16a34a" /><stop offset="1" stopColor="#0f6b33" /></linearGradient>
          <linearGradient id="lxCj2" x1="0" x2="1"><stop offset="0" stopColor="#22c55e" /><stop offset="1" stopColor="#15803d" /></linearGradient>
          <linearGradient id="lxCinta" x1="0" x2="1"><stop offset="0" stopColor="#fde047" /><stop offset="1" stopColor="#ca8a04" /></linearGradient>
          <radialGradient id="lxPiel" cx=".45" cy=".4"><stop offset="0" stopColor="#ffd9bf" /><stop offset="1" stopColor="#f2b48f" /></radialGradient>
          <radialGradient id="lxBarba" cx=".4" cy=".3"><stop offset="0" stopColor="#fff" /><stop offset="1" stopColor="#d6dde8" /></radialGradient>
          <clipPath id="lxDentro"><rect x="-200" y="-400" width="700" height="575" /></clipPath>
        </defs>
        <ellipse cx="150" cy="287" rx="120" ry="10" fill="#000" opacity=".35" />
        <g className="lx-chispa">
          <g fill="#fde68a">
            <path d="M150 60l5 14 14 5-14 5-5 14-5-14-14-5 14-5z" />
            <path d="M80 100l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" />
            <path d="M225 95l3 9 9 3-9 3-3 9-3-9-9-3 9-3z" />
          </g>
        </g>
        <g clipPath="url(#lxDentro)">
          <g className="lx-santa">
            <path d="M88 178 C 92 130, 120 112, 150 112 C 180 112, 208 130, 212 178 Z" fill="#dc2626" />
            <path d="M150 116 L150 178" stroke="#f8fafc" strokeWidth="12" />
            <g className="lx-brazo">
              <path d="M200 140 C 222 128, 232 108, 236 92" stroke="#dc2626" strokeWidth="20" strokeLinecap="round" fill="none" />
              <circle cx="237" cy="86" r="12" fill="#f8fafc" />
              <circle cx="238" cy="76" r="10" fill="url(#lxPiel)" />
            </g>
            <path d="M100 142 C 86 150, 82 164, 86 176" stroke="#dc2626" strokeWidth="18" strokeLinecap="round" fill="none" />
            <circle cx="150" cy="78" r="34" fill="url(#lxPiel)" />
            <path d="M112 80 C 110 120, 132 140, 150 140 C 168 140, 190 120, 188 80 C 178 98, 164 100, 150 100 C 136 100, 122 98, 112 80 Z" fill="url(#lxBarba)" />
            <path d="M130 96 C 138 90, 146 92, 150 96 C 154 92, 162 90, 170 96 C 162 102, 154 100, 150 98 C 146 100, 138 102, 130 96 Z" fill="#fff" />
            <circle cx="150" cy="88" r="6" fill="#f59b8a" />
            <circle cx="138" cy="74" r="3.6" fill="#1e293b" /><circle cx="162" cy="74" r="3.6" fill="#1e293b" />
            <circle cx="139" cy="73" r="1.2" fill="#fff" /><circle cx="163" cy="73" r="1.2" fill="#fff" />
            <path d="M131 66 Q 138 61 145 65" stroke="#fff" strokeWidth="4" strokeLinecap="round" fill="none" />
            <path d="M155 65 Q 162 61 169 66" stroke="#fff" strokeWidth="4" strokeLinecap="round" fill="none" />
            <circle cx="128" cy="84" r="6" fill="#fb7185" opacity=".35" /><circle cx="172" cy="84" r="6" fill="#fb7185" opacity=".35" />
            <path d="M116 58 C 120 26, 150 12, 178 22 C 196 30, 204 48, 206 64 C 196 50, 186 44, 180 46 L 184 58 Z" fill="#dc2626" />
            <rect x="112" y="50" width="76" height="16" rx="8" fill="#f8fafc" />
            <circle cx="208" cy="68" r="10" fill="#f8fafc" />
          </g>
        </g>
        <g className="lx-caja">
          <rect x="60" y="175" width="180" height="105" rx="8" fill="url(#lxCj)" />
          <rect x="136" y="175" width="28" height="105" fill="url(#lxCinta)" />
          <rect x="60" y="175" width="180" height="10" fill="#000" opacity=".15" />
          <g className="lx-tapa">
            <rect x="50" y="148" width="200" height="30" rx="7" fill="url(#lxCj2)" />
            <rect x="134" y="148" width="32" height="30" fill="url(#lxCinta)" />
            <path d="M150 148 C 118 112, 96 128, 112 146 Z" fill="#facc15" />
            <path d="M150 148 C 182 112, 204 128, 188 146 Z" fill="#eab308" />
            <circle cx="150" cy="146" r="9" fill="#ca8a04" />
          </g>
        </g>
      </svg>
    </div>
  );
}
