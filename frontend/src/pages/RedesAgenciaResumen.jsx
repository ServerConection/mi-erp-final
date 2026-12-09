// Resumen estilo WinTracker para Redes Agencia (una agencia a la vez).
// Datos: GET /api/redes/agencia-wintracker — todo sale del ERP (Bitrix,
// inversión sincronizada, envios_ventas). Cálculos en utils/redesAgenciaModelo.
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, Area, AreaChart } from "recharts";
import { BadgeDollarSign, CheckCircle2, ChevronDown, CreditCard, Flag, LayoutGrid, MapPin, Pencil, RefreshCw, ShoppingBag, ShoppingCart, Sigma, Target, TrendingUp, Users, X } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { construirModelo, PLATAFORMAS } from "../utils/redesAgenciaModelo";
import { Calidad, Campanas, Consolidado, GraficosPeriodo, InsightsGoogle, InsightsMeta } from "./RedesAgenciaSecciones";
import "./RedesAgenciaResumen.css";

const API = import.meta.env.VITE_API_URL;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token") || ""}`, "Content-Type": "application/json" });

const PLAT = {
  GOOGLE: { nombre: "Google Ads", sub: "Search + Performance Max", color: "#4285f4", letra: "G" },
  META: { nombre: "Meta Ads", sub: "Facebook + Instagram", color: "#8b5cf6", letra: "M" },
  TIKTOK: { nombre: "TikTok Ads", sub: "In-Feed + Spark Ads", color: "#111827", letra: "T" },
  OTROS: { nombre: "Sin plataforma", sub: "Origen sin UTM identificable", color: "#94a3b8", letra: "?" },
};
const TONOS = { verde: "#16a34a", ambar: "#f59e0b", rojo: "#ef4444", gris: "#94a3b8" };

const num = (v) => (v == null ? "—" : Number(v).toLocaleString("es-EC", { maximumFractionDigits: 0 }));
const money = (v, dec = 2) => (v == null || !Number.isFinite(Number(v)) ? "—" : `$${Number(v).toLocaleString("es-EC", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`);
const pctTxt = (v, dec = 1) => (v == null || !Number.isFinite(Number(v)) ? "—" : `${Number(v).toFixed(dec)}%`);
const fmt = (v, formato) => (formato === "money" ? money(v) : formato === "pct" ? pctTxt(v) : num(v));
const delta = (v) => (v == null ? null : `${v >= 0 ? "▲ +" : "▼ "}${v.toFixed(1)}%`);
const ddmm = (iso) => `${iso.slice(8)}/${iso.slice(5, 7)}`;

// Centroides aproximados de las provincias del Ecuador (para el mapa de calor).
const PROVINCIAS = {
  AZUAY: [-2.9, -79.0], BOLIVAR: [-1.6, -79.0], CANAR: [-2.55, -78.94], CARCHI: [0.8, -77.9], CHIMBORAZO: [-1.67, -78.65],
  COTOPAXI: [-0.93, -78.6], "EL ORO": [-3.45, -79.9], ESMERALDAS: [0.96, -79.65], GALAPAGOS: [-0.75, -90.3], GUAYAS: [-2.2, -79.9],
  IMBABURA: [0.35, -78.12], LOJA: [-4.0, -79.2], "LOS RIOS": [-1.45, -79.5], MANABI: [-1.05, -80.45], "MORONA SANTIAGO": [-2.3, -78.12],
  NAPO: [-0.99, -77.81], ORELLANA: [-0.46, -76.99], PASTAZA: [-1.49, -78.0], PICHINCHA: [-0.18, -78.47], "SANTA ELENA": [-2.23, -80.86],
  "SANTO DOMINGO": [-0.25, -79.17], SUCUMBIOS: [0.09, -76.89], TUNGURAHUA: [-1.25, -78.62], "ZAMORA CHINCHIPE": [-4.07, -78.95],
};
const sinTildes = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().trim();
const coordProvincia = (nombre) => {
  const k = sinTildes(nombre);
  const clave = Object.keys(PROVINCIAS).find((p) => k === p || k.startsWith(p) || k.includes(p));
  return clave ? PROVINCIAS[clave] : null;
};
const titulo = (s) => sinTildes(s) === s ? s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : s;

function Sparkline({ data, dataKey, color }) {
  if (!data?.length) return null;
  return <div className="wt-spark"><ResponsiveContainer width="100%" height={34}>
    <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
      <Area type="monotone" dataKey={dataKey} stroke={color} fill={color} fillOpacity={0.12} strokeWidth={1.5} isAnimationActive={false} dot={false} />
    </AreaChart>
  </ResponsiveContainer></div>;
}

function KpiStrip({ modelo }) {
  const p = modelo.periodo;
  return <section className="wt-strip">
    <article>
      <span className="wt-strip-icon"><Users size={18} /></span>
      <div><small>Negociaciones · <i>Bitrix</i></small><strong>{num(p.leads)}</strong>
        <em className="wt-ok">↳ {num(p.negociables)} negociables ({pctTxt(p.pctNeg == null ? null : p.pctNeg * 100, 0)})</em>
        <div className="wt-mini-bar"><i style={{ width: `${Math.min(100, (p.pctNeg || 0) * 100)}%` }} /></div>
        <Sparkline data={p.serie} dataKey="leads" color="#1e3a8a" /></div>
    </article>
    <article>
      <span className="wt-strip-icon"><CreditCard size={18} /></span>
      <div><small>Inversión</small><strong>{money(p.inversion)}</strong><em>{p.inversion ? "Inversión sincronizada" : "Sin inversión registrada"}</em>
        <Sparkline data={p.serie} dataKey="inversion" color="#64748b" /></div>
    </article>
    <article>
      <span className="wt-strip-icon wt-gold"><CheckCircle2 size={18} /></span>
      <div><small>CPL total</small><strong>{money(p.cpl)}</strong><em className="wt-ok">↳ {money(p.cplNeg)} negociable</em>
        <Sparkline data={p.serie.map((d) => ({ ...d, cpl: d.leads ? d.inversion / d.leads : 0 }))} dataKey="cpl" color="#f59e0b" /></div>
    </article>
    <article>
      <span className="wt-strip-icon wt-violet"><ShoppingBag size={18} /></span>
      <div><small>Ventas</small><strong>{num(p.ventas)}</strong>
        <em><b className="wt-dot" style={{ background: "#8b5cf6" }} />{num(p.erpIngresadas)} con registro ERP · <b className="wt-dot" style={{ background: "#16a34a" }} />{num(p.erpActivas)} activas</em>
        <Sparkline data={p.serie} dataKey="ventas" color="#8b5cf6" /></div>
    </article>
    <article>
      <span className="wt-strip-icon wt-green"><ShoppingCart size={18} /></span>
      <div><small>CPV total</small><strong>{money(p.cpv)}</strong><em><b className="wt-dot" style={{ background: "#16a34a" }} />{money(p.cpvActiva)} por venta activa</em>
        <Sparkline data={p.serie.map((d) => ({ ...d, cpv: d.ventas ? d.inversion / d.ventas : 0 }))} dataKey="cpv" color="#16a34a" /></div>
    </article>
  </section>;
}

function Proyeccion({ modelo }) {
  const [abierto, setAbierto] = useState(true);
  const pr = modelo.proyeccion, mes = modelo.mes;
  const tarjetas = pr ? [
    ["Leads proyectados", num(pr.leads.valor), `banda ${num(pr.leads.min)}–${num(pr.leads.max)}`, pr.leads.vsAnt, false],
    ["CPL proyectado", money(pr.cpl.valor), `banda ${money(pr.cpl.min)}–${money(pr.cpl.max)}`, pr.cpl.vsAnt, true],
    ["Ventas proyectadas", num(pr.ventas.valor), `banda ${num(pr.ventas.min)}–${num(pr.ventas.max)}`, pr.ventas.vsAnt, false],
    ["CPV proyectado", money(pr.cpv.valor), `banda ${money(pr.cpv.min)}–${money(pr.cpv.max)}`, pr.cpv.vsAnt, true],
  ] : [];
  return <section className="wt-dark">
    <header onClick={() => setAbierto((v) => !v)}>
      <span className="wt-dark-icon"><LayoutGrid size={18} /></span>
      <div><h2>Resumen</h2><p>Vista general del periodo</p></div>
      <ChevronDown size={18} className={abierto ? "wt-rot" : ""} />
    </header>
    {abierto && <div className="wt-dark-body">
      <div className="wt-proj-title"><span><TrendingUp size={15} /></span><b>Proyección del mes</b><small>Día {mes.diaActual} de {mes.diasMes} · quedan {mes.restantes} días</small></div>
      {pr ? <>
        <p className="wt-proj-text">A este ritmo cerrarás <b>{mes.nombre.split(" ")[0].toLowerCase()}</b> con <em>~{num(pr.leads.valor)} leads</em>, <em>~{num(pr.ventas.valor)} ventas</em>, cpl <em>~{money(pr.cpl.valor)}</em> y cpv <em>~{money(pr.cpv.valor)}</em>.</p>
        <div className="wt-proj-grid">{tarjetas.map(([label, valor, banda, vs, menorEsMejor]) => {
          const bueno = vs == null ? null : menorEsMejor ? vs <= 0 : vs >= 0;
          return <article key={label}><span>{label}</span><b>{valor}</b><small>{banda}</small>
            {vs != null && <i className={bueno ? "wt-up" : "wt-down"}>{delta(vs)} <span>vs mes ant.</span></i>}</article>;
        })}</div>
        <p className="wt-foot">Estimación por ritmo diario ponderado (más peso a los últimos 7 días completos) sobre lo que llevas del mes. La banda refleja la variabilidad diaria (±1 desviación estándar). No es una previsión garantizada.</p>
      </> : <p className="wt-proj-text">Aún no hay días completos en {mes.nombre.toLowerCase()} para proyectar.</p>}
    </div>}
  </section>;
}

function Plataformas({ modelo }) {
  const activas = modelo.plataformas.filter((p) => p.activa).length;
  return <section className="wt-block">
    <h3 className="wt-label">Plataformas activas <small>({activas} de {modelo.plataformas.length} con leads en el período)</small></h3>
    <div className="wt-plat-grid">{modelo.plataformas.map((p) => {
      const cfg = PLAT[p.id];
      return <article key={p.id} className={`wt-plat ${p.activa ? "" : "wt-off"}`}>
        <header><span className="wt-plat-logo" style={{ "--c": cfg.color }}>{cfg.letra}</span>
          <div><b>{cfg.nombre}</b><small>{cfg.sub}</small></div>
          <em className={p.activa ? "wt-badge-on" : "wt-badge-off"}>{p.activa ? "Activa" : "Sin arrancar"}</em></header>
        <div className="wt-plat-metrics">
          <div><small>Leads</small><b>{p.activa ? num(p.leads) : "—"}</b></div>
          <div><small>Inversión</small><b>{p.inversion == null ? <span className="wt-nd" title="La inversión del ERP llega como total diario de la agencia, sin desglose por plataforma.">sin dato</span> : money(p.inversion)}</b></div>
          <div><small>CPL</small><b>{money(p.cpl)}</b></div>
          <div><small>CPV</small><b>{money(p.cpv)}</b></div>
        </div>
        <footer>{p.activa ? `${num(p.ventas)} ventas confirmadas · ${num(p.negociables)} negociables` : "Sin leads en el período"}</footer>
      </article>;
    })}</div>
  </section>;
}

function Barra({ valor, meta, tono, color }) {
  const ancho = meta ? Math.min(100, (valor / meta) * 100) : 0;
  return <div className="wt-bar"><i style={{ width: `${ancho}%`, background: color || TONOS[tono] || "#3b82f6" }} /></div>;
}

function Gauge({ v }) {
  const avance = v.avance == null ? 0 : Math.min(100, v.avance);
  const r = 52, c = Math.PI * r;
  const color = TONOS[v.tono];
  const ang = Math.PI * (1 - Math.min(100, v.avance || 0) / 100);
  return <article className="wt-gauge">
    <header><small>{v.label}</small><em style={{ color }}>{v.tono === "verde" ? "▲" : v.tono === "gris" ? "" : "▼"} {v.estado}</em></header>
    <svg viewBox="0 0 140 84">
      <path d="M18 74 A52 52 0 0 1 122 74" fill="none" stroke="#e2e8f0" strokeWidth="12" strokeLinecap="round" />
      <path d="M18 74 A52 52 0 0 1 122 74" fill="none" stroke={color} strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(avance / 100) * c} ${c}`} />
      {v.avance != null && <line x1="70" y1="74" x2={70 + 40 * Math.cos(ang)} y2={74 - 40 * Math.sin(ang)} stroke="#0f172a" strokeWidth="2.5" strokeLinecap="round" />}
      <text x="70" y="70" textAnchor="middle" className="wt-gauge-num">{v.avance == null ? "—" : `${v.avance.toFixed(1)}%`}</text>
    </svg>
    <p><b>{v.formato === "money" ? money(v.actual, 0) : num(v.actual)}</b> <span>/ {v.meta ? (v.formato === "money" ? money(v.meta, 0) : num(v.meta)) : "sin meta"}</span></p>
  </article>;
}

function Objetivos({ modelo, onEditar }) {
  const { mes, objetivos } = modelo;
  const fila = (label, actual, meta, formato, tipo = "obj", colorBase) => {
    const pctAv = actual != null && meta ? (actual / meta) * 100 : null;
    const tono = tipo === "max" ? (pctAv == null ? "gris" : pctAv <= 100 ? "verde" : "rojo") : null;
    return <div className="wt-obj-cell">
      <header><small>{label}</small><em style={{ color: tono ? TONOS[tono] : "#16a34a" }}>{pctAv == null ? "" : `${pctAv.toFixed(1)}%`}</em></header>
      <p><b>{actual == null ? <span className="wt-nd">sin dato</span> : fmt(actual, formato)}</b> <span>{tipo === "max" ? "/ máx " : "/ "}{meta ? fmt(meta, formato) : "—"}</span></p>
      <Barra valor={actual || 0} meta={meta} color={tono ? TONOS[tono] : colorBase} />
    </div>;
  };
  return <section className="wt-card">
    <header className="wt-card-head"><span className="wt-head-icon"><Flag size={17} /></span>
      <div><h3>Objetivos {mes.nombre}</h3><small>Día {mes.diaActual} de {mes.diasMes} ({mes.pctMes.toFixed(1)}% del mes)</small></div>
      <button className="wt-link" onClick={onEditar}><Pencil size={14} /> Editar</button></header>
    <div className="wt-mes-bar"><small>Mes</small><div><i style={{ width: `${mes.pctMes}%` }} /></div><span>{mes.pctMes.toFixed(1)}% transcurrido</span></div>
    {!objetivos.tieneMetas && <div className="wt-hint">Todavía no hay objetivos para {mes.nombre.toLowerCase()}. Usa <b>Editar</b> para cargar presupuesto, leads, ventas y CPL máximo por plataforma.</div>}
    {modelo.plataformas.filter((p) => p.id !== "OTROS" && (p.objetivo || p.activa)).map((p) => {
      const o = p.objetivo || {};
      const cfg = PLAT[p.id];
      const cpl = p.mes.inversion == null ? null : (p.mes.leads ? p.mes.inversion / p.mes.leads : null);
      return <div key={p.id} className="wt-obj-row">
        <h4><span className="wt-plat-logo sm" style={{ "--c": cfg.color }}>{cfg.letra}</span>{cfg.nombre}</h4>
        <div className="wt-obj-grid">
          {fila("Presupuesto", p.mes.inversion, o.presupuesto, "money", "obj", cfg.color)}
          {fila("Leads", p.mes.leads, o.leads, "number", "obj", cfg.color)}
          {fila("Ventas", p.mes.ventas, o.ventas, "number", "obj", cfg.color)}
          {fila("CPL", cpl, o.cpl_max, "money", "max")}
        </div>
      </div>;
    })}
    <Total modelo={modelo} />
  </section>;
}

function Total({ modelo }) {
  const { volumen, eficiencia, particion, proyeccion, objetivos } = modelo;
  const ef = Object.fromEntries(eficiencia.map((e) => [e.id, e]));
  const pills = [];
  if (proyeccion) {
    pills.push(["Inv", money(proyeccion.inversion.valor, 0), objetivos.total.presupuesto ? money(objetivos.total.presupuesto, 0) : null, proyeccion.inversion.valor <= (objetivos.total.presupuesto || Infinity)]);
    pills.push(["Leads", num(proyeccion.leads.valor), objetivos.total.leads ? num(objetivos.total.leads) : null, proyeccion.leads.valor >= (objetivos.total.leads || 0)]);
    pills.push(["Ventas", num(proyeccion.ventas.valor), objetivos.total.ventas ? num(objetivos.total.ventas) : null, proyeccion.ventas.valor >= (objetivos.total.ventas || 0)]);
    pills.push(["CPL", money(proyeccion.cpl.valor), objetivos.total.cpl_max ? `máx ${money(objetivos.total.cpl_max)}` : null, proyeccion.cpl.valor <= (objetivos.total.cpl_max || Infinity)]);
  }
  for (const id of ["atc", "efic", "neg"]) {
    const e = ef[id];
    pills.push([e.label.replace("Efic. negociables", "Efic.Neg").replace("% Negociables", "%Neg").replace("% ATC", "ATC"), pctTxt(e.valor), e.meta != null ? `${e.textoMeta} ${pctTxt(e.meta)}` : null, e.tono === "verde"]);
  }
  return <div className="wt-total">
    <h4><span className="wt-sigma"><Sigma size={13} /></span>Total</h4>
    <h5><TrendingUp size={13} /> Volumen del mes</h5>
    <div className="wt-gauges">{volumen.map((v) => <Gauge key={v.id} v={v} />)}</div>
    <h5><Target size={13} /> Eficiencia y calidad</h5>
    <div className="wt-eff-grid">{eficiencia.map((e) => {
      const ancho = e.ratio == null ? 0 : Math.min(100, e.ratio * 100 / 1.5);
      return <article key={e.id} className="wt-eff">
        <header><small>{e.label}</small><em style={{ color: TONOS[e.tono] }}>● {e.estado}</em></header>
        <p><b>{fmt(e.valor, e.formato)}</b> <span>{e.meta != null ? `${e.textoMeta} ${fmt(e.meta, e.formato)}` : "sin meta"}</span>
          <strong>{e.ratio == null ? "—" : `${Math.min(150, e.ratio * 100).toFixed(0)}%`}</strong></p>
        <div className="wt-bar"><i style={{ width: `${e.ratio == null ? 0 : e.tipo === "obj" ? Math.min(100, e.ratio * 100) : ancho}%`, background: TONOS[e.tono] }} /></div>
      </article>;
    })}</div>
    {particion && <p className="wt-note">ⓘ Partición del volumen del mes: ATC <b>{pctTxt(particion.atc)}</b> + Fuera cobertura <b>{pctTxt(particion.fuera)}</b> + Innegociable <b>{pctTxt(particion.innegociable)}</b> + Negociables <b>{pctTxt(particion.negociables)}</b>{particion.otros > 0.05 && <> + Otras etapas <b>{pctTxt(particion.otros)}</b></>} = 100%</p>}
    {pills.length > 0 && <>
      <h5><TrendingUp size={13} /> Proyección fin de mes (al ritmo actual)</h5>
      <div className="wt-pills">{pills.map(([label, valor, meta, ok]) => <span key={label} className="wt-pill"><i style={{ background: meta == null ? TONOS.gris : ok ? TONOS.verde : TONOS.ambar }} />{label}: {valor}{meta ? ` / ${meta}` : ""}</span>)}</div>
    </>}
  </div>;
}

function Semanal({ modelo }) {
  const data = modelo.semanas.map((s) => ({ ...s, eficTotal: s.cvr }));
  return <section className="wt-card">
    <header className="wt-card-head"><span className="wt-head-icon"><Flag size={17} /></span><div><h3>Evolución semanal</h3></div>
      <small className="wt-right">4 semanas · {modelo.semanas[0].etiqueta} → {modelo.semanas[3].etiqueta}{modelo.semanas[3].enCurso ? " · última semana en curso" : ""}</small></header>
    <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="etiqueta" tick={{ fontSize: 11 }} />
        <YAxis yAxisId="l" tick={{ fontSize: 10 }} label={{ value: "Leads / Ventas", angle: -90, position: "insideLeft", fontSize: 10 }} />
        <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10 }} label={{ value: "$ / %", angle: 90, position: "insideRight", fontSize: 10 }} />
        <Tooltip formatter={(v, name) => (/\$/.test(name) ? money(v) : /%/.test(name) ? pctTxt(v) : num(v))} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar yAxisId="l" dataKey="negociables" name="Gestionables" stackId="a" fill="#34a873" />
        <Bar yAxisId="l" dataKey="noGestionables" name="No gestionables" stackId="a" fill="#f5a623" radius={[6, 6, 0, 0]} />
        <Line yAxisId="l" dataKey="ventas" name="Ventas" stroke="#0b1739" strokeWidth={2.5} dot />
        <Line yAxisId="r" dataKey="cNeg" name="C/Neg ($)" stroke="#ec4899" strokeWidth={2} dot />
        <Line yAxisId="r" dataKey="cpv" name="CPV ($)" stroke="#ef4444" strokeDasharray="5 4" strokeWidth={2} dot />
        <Line yAxisId="r" dataKey="eficNeg" name="Efic. Neg %" stroke="#8b5cf6" strokeDasharray="3 3" strokeWidth={2} dot />
        <Line yAxisId="r" dataKey="eficTotal" name="Efic. Total %" stroke="#3b82f6" strokeDasharray="3 3" strokeWidth={2} dot />
      </ComposedChart>
    </ResponsiveContainer>
    <div className="wt-table-wrap"><table className="wt-table"><thead><tr>
      <th>Semana</th><th>Leads</th><th>Inversión</th><th>CPL</th><th className="wt-green-t">C/Neg</th><th>Ventas</th><th>CPV</th><th>CVR %</th><th className="wt-amber-t">Efic. Neg %</th><th className="wt-amber-t">% Neg</th><th className="wt-amber-t">% ATC</th>
    </tr></thead><tbody>{modelo.semanas.map((s) => <tr key={s.ini}>
      <td>{s.etiqueta}{s.enCurso && <small className="wt-encurso"> en curso</small>}</td><td>{num(s.leads)}</td><td>{money(s.inversion, 0)}</td><td>{money(s.cpl)}</td>
      <td className="wt-green-t">{money(s.cNeg)}</td><td><b>{num(s.ventas)}</b></td><td>{money(s.cpv)}</td><td>{pctTxt(s.cvr)}</td>
      <td className="wt-amber-t">{pctTxt(s.eficNeg)}</td><td className="wt-amber-t">{pctTxt(s.pctNeg)}</td><td className="wt-amber-t">{pctTxt(s.pctAtc)}</td>
    </tr>)}</tbody></table></div>
  </section>;
}

function MapaProvincias({ provincias }) {
  const divRef = useRef(null);
  const mapRef = useRef(null);
  const capaRef = useRef(null);
  useEffect(() => {
    if (!divRef.current || mapRef.current) return;
    const map = L.map(divRef.current, { zoomControl: false, attributionControl: false, scrollWheelZoom: false }).setView([-1.6, -78.4], 5.6);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png", { maxZoom: 10 }).addTo(map);
    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (capaRef.current) capaRef.current.remove();
    const max = Math.max(1, ...provincias.map((p) => p.leads));
    const capa = L.layerGroup();
    for (const p of provincias) {
      const c = coordProvincia(p.provincia);
      if (!c) continue;
      const t = p.leads / max;
      L.circleMarker(c, { radius: 5 + 16 * Math.sqrt(t), color: "#15803d", weight: 1, fillColor: "#16a34a", fillOpacity: 0.25 + 0.6 * t })
        .bindTooltip(`${titulo(p.provincia)}: ${p.leads} leads · ${p.activos} activos`).addTo(capa);
    }
    capa.addTo(map);
    capaRef.current = capa;
  }, [provincias]);
  return <div className="wt-map"><div ref={divRef} /><footer><span>menos</span><i /><span>más</span></footer></div>;
}

function DatosErp({ modelo, agencia }) {
  const { erp } = modelo;
  const totalProv = erp.provincias.reduce((a, p) => a + p.leads, 0);
  const totalPago = erp.formaPago.reduce((a, p) => a + p.n, 0);
  return <section className="wt-card">
    <header className="wt-card-head"><span className="wt-head-icon"><MapPin size={17} /></span>
      <div><h3>Datos del ERP de {agencia === "VELSA" ? "Velsa" : "Novonet"}</h3>
        <small>Cruce con envios_ventas por ID de Bitrix. Cobertura actual: <b>{pctTxt(erp.cobertura, 0)}</b> de los leads del período ({num(erp.conDato)} de {num(erp.totalLeads)}) ya tienen dato del ERP.</small></div>
      <small className="wt-right">Provincia · forma de pago · estatus real Telcos</small></header>
    {erp.conDato === 0 ? <div className="wt-hint">Ningún lead del período tiene todavía una venta registrada en el ERP.</div> : <>
      <div className="wt-erp-top">
        <div><h6>Mapa de calor · Ecuador</h6><MapaProvincias provincias={erp.provincias} /></div>
        <div className="wt-table-wrap"><table className="wt-table"><thead><tr><th>Provincia</th><th>Leads</th><th>%</th><th>Activos</th></tr></thead>
          <tbody>{erp.provincias.map((p) => <tr key={p.provincia}><td>{titulo(p.provincia)}</td><td>{num(p.leads)}</td><td className="wt-muted">{pctTxt(totalProv ? p.leads / totalProv * 100 : null)}</td><td><b>{num(p.activos)}</b></td></tr>)}</tbody></table>
          <p className="wt-foot-light">Provincia tomada del registro de venta en el ERP. Leads = leads del período con venta registrada; Activos = estatus real ACTIVO.</p></div>
      </div>
      <div className="wt-erp-bottom">
        <div><h6>Forma de pago</h6>{erp.formaPago.map((f) => <div className="wt-hbar" key={f.nombre}><span>{titulo(f.nombre)}</span><div><i style={{ width: `${totalPago ? f.n / totalPago * 100 : 0}%` }} /></div><em>{f.n} · {pctTxt(totalPago ? f.n / totalPago * 100 : null, 0)}</em></div>)}</div>
        <div><h6>Estatus real (Telcos)</h6>{erp.estatus.map((e) => <div className="wt-status-row" key={e.nombre}><span className={/^ACTIVO$/i.test(e.nombre) ? "wt-activo" : ""}>{/^ACTIVO$/i.test(e.nombre) && "● "}{titulo(e.nombre)}</span><b>{num(e.n)}</b></div>)}</div>
      </div>
    </>}
  </section>;
}

function EditorObjetivos({ modelo, agencia, onCerrar, onGuardado }) {
  const inicial = () => ({
    plataformas: Object.fromEntries(PLATAFORMAS.map((p) => {
      const o = modelo.objetivos.plataformas[p] || {};
      return [p, { presupuesto: o.presupuesto ?? "", leads: o.leads ?? "", ventas: o.ventas ?? "", cpl_max: o.cpl_max ?? "" }];
    })),
    calidad: { ...modelo.objetivos.calidad },
  });
  const [form, setForm] = useState(inicial);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState("");
  const setPlat = (p, k, v) => setForm((f) => ({ ...f, plataformas: { ...f.plataformas, [p]: { ...f.plataformas[p], [k]: v } } }));
  const setCal = (k, v) => setForm((f) => ({ ...f, calidad: { ...f.calidad, [k]: v } }));
  const guardar = async () => {
    setGuardando(true); setError("");
    try {
      const plataformas = Object.fromEntries(PLATAFORMAS.map((p) => {
        const x = form.plataformas[p];
        return [p, { presupuesto: Number(x.presupuesto || 0), leads: Math.round(Number(x.leads || 0)), ventas: Math.round(Number(x.ventas || 0)), cpl_max: x.cpl_max === "" || x.cpl_max == null ? null : Number(x.cpl_max) }];
      }));
      const r = await fetch(`${API}/api/redes/agencia-wintracker/objetivos`, { method: "POST", headers: headers(), body: JSON.stringify({ mes: modelo.mes.ini, agencia, plataformas, calidad: form.calidad }) });
      const j = await r.json();
      if (!r.ok || !j.success) throw new Error(j.message || "No se pudieron guardar los objetivos");
      onGuardado();
    } catch (e) { setError(e.message); } finally { setGuardando(false); }
  };
  const campo = (valor, onChange, paso = "1") => <input type="number" min="0" step={paso} value={valor ?? ""} onChange={(e) => onChange(e.target.value)} />;
  const calidad = [["efic_neg_obj", "Efic. negociables (obj %)"], ["pct_neg_obj", "% Negociables (obj %)"], ["atc_max", "% ATC (máx %)"], ["fuera_cob_max", "% Fuera cobertura (máx %)"], ["innegociable_max", "% Innegociable (máx %)"], ["tasa_activacion_obj", "Tasa activación (obj %)"]];
  return <div className="wt-modal" onClick={onCerrar}><div className="wt-modal-box" onClick={(e) => e.stopPropagation()}>
    <header><h3>Objetivos {modelo.mes.nombre} · {agencia}</h3><button onClick={onCerrar} aria-label="Cerrar"><X size={18} /></button></header>
    <table className="wt-table wt-form"><thead><tr><th>Plataforma</th><th>Presupuesto ($)</th><th>Leads</th><th>Ventas</th><th>CPL máx ($)</th></tr></thead>
      <tbody>{PLATAFORMAS.map((p) => <tr key={p}><td><b>{PLAT[p].nombre}</b></td>
        <td>{campo(form.plataformas[p].presupuesto, (v) => setPlat(p, "presupuesto", v), "0.01")}</td>
        <td>{campo(form.plataformas[p].leads, (v) => setPlat(p, "leads", v))}</td>
        <td>{campo(form.plataformas[p].ventas, (v) => setPlat(p, "ventas", v))}</td>
        <td>{campo(form.plataformas[p].cpl_max, (v) => setPlat(p, "cpl_max", v), "0.01")}</td></tr>)}</tbody></table>
    <h4>Metas de eficiencia y calidad del total</h4>
    <div className="wt-form-grid">{calidad.map(([k, label]) => <label key={k}>{label}{campo(form.calidad[k], (v) => setCal(k, v), "0.1")}</label>)}</div>
    <p className="wt-foot-light">El total del mes es la suma de las plataformas. El CPL máximo del total se calcula como presupuesto / leads.</p>
    {error && <div className="ra-error">{error}</div>}
    <footer><button className="wt-btn-ghost" onClick={onCerrar}>Cancelar</button><button className="wt-btn" disabled={guardando} onClick={guardar}>{guardando ? "Guardando…" : "Guardar objetivos"}</button></footer>
  </div></div>;
}

// Pestañas que necesitan el detalle por lead (se pide solo al abrirlas).
const TABS_DETALLE = new Set(["campanas", "calidad", "google", "meta"]);

function useJson(url, activo) {
  const [estado, setEstado] = useState({ data: null, loading: activo, error: "" });
  useEffect(() => {
    if (!activo || !url) return undefined;
    const ctrl = new AbortController();
    queueMicrotask(() => { if (!ctrl.signal.aborted) setEstado((e) => ({ ...e, loading: true, error: "" })); });
    fetch(url, { headers: headers(), signal: ctrl.signal, cache: "no-store" })
      .then(async (r) => { const j = await r.json(); if (!r.ok || !j.success) throw new Error(j.message || "No fue posible cargar los datos"); setEstado({ data: j, loading: false, error: "" }); })
      .catch((e) => { if (e.name !== "AbortError") setEstado((x) => ({ ...x, loading: false, error: e.message })); });
    return () => ctrl.abort();
  }, [url, activo]);
  return estado;
}

export default function RedesAgenciaResumen({ agencia, dates, refresh, tab = "resumen", onTotalLeads }) {
  const [editar, setEditar] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const params = new URLSearchParams({ agencia, fechaDesde: dates.from, fechaHasta: dates.to, _r: `${refresh}-${recarga}` }).toString();
  const resumen = useJson(`${API}/api/redes/agencia-wintracker?${params}`, true);
  const necesitaDetalle = TABS_DETALLE.has(tab);
  const paramsDetalle = new URLSearchParams({ agencia, fechaDesde: dates.from, fechaHasta: dates.to, _r: String(refresh) }).toString();
  const detalle = useJson(`${API}/api/redes/agencia-wintracker/detalle?${paramsDetalle}`, necesitaDetalle);

  const modelo = useMemo(() => (resumen.data ? construirModelo(resumen.data) : null), [resumen.data]);
  const filas = detalle.data?.data || [];
  useEffect(() => { if (modelo && onTotalLeads) onTotalLeads(modelo.periodo.leads); }, [modelo, onTotalLeads]);

  if (resumen.error) return <div className="ra-error">{resumen.error}</div>;
  if (!modelo) return <div className="ra-loading"><RefreshCw className="ra-spin" /> Cargando…</div>;

  const cuerpoDetalle = (render) => {
    if (detalle.error) return <div className="ra-error">{detalle.error}</div>;
    if (!detalle.data) return <div className="ra-loading"><RefreshCw className="ra-spin" /> Cargando leads del período…</div>;
    return <>
      {detalle.data.truncado && <div className="wt-hint">El período tiene demasiados leads; se analizan los 30.000 más recientes. Acorta el rango para ver el total.</div>}
      {render(filas)}
    </>;
  };

  return <div className={`wt-resumen ${resumen.loading || (necesitaDetalle && detalle.loading) ? "wt-cargando" : ""}`}>
    <KpiStrip modelo={modelo} />
    {tab === "resumen" && <>
      <Proyeccion modelo={modelo} />
      <Plataformas modelo={modelo} />
      <Objetivos modelo={modelo} onEditar={() => setEditar(true)} />
      <GraficosPeriodo modelo={modelo} />
      <Semanal modelo={modelo} />
      <DatosErp modelo={modelo} agencia={agencia} />
    </>}
    {tab === "consolidado" && <Consolidado modelo={modelo} />}
    {tab === "campanas" && cuerpoDetalle((rows) => <Campanas rows={rows} />)}
    {tab === "calidad" && cuerpoDetalle((rows) => <Calidad rows={rows} />)}
    {tab === "google" && cuerpoDetalle((rows) => <InsightsGoogle rows={rows} />)}
    {tab === "meta" && cuerpoDetalle((rows) => <InsightsMeta rows={rows} />)}
    <p className="wt-foot-light wt-center">Datos del ERP hasta {ddmm(modelo.corte)} · {createElement(BadgeDollarSign, { size: 11 })} inversión sincronizada</p>
    {editar && <EditorObjetivos modelo={modelo} agencia={agencia} onCerrar={() => setEditar(false)} onGuardado={() => { setEditar(false); setRecarga((v) => v + 1); }} />}
  </div>;
}
