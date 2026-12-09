// Secciones de Redes Agencia estilo WinTracker (además del Resumen):
// Gráficos del período, Consolidado diario, Campañas, Calidad de leads,
// Insights Google Ads e Insights Meta. Solo datos del ERP.
import { Fragment, useMemo, useState } from "react";
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, CalendarDays, ChevronDown, ChevronRight, Clock, Filter, Gauge, Megaphone, MousePointerClick, ShieldCheck, Target, Timer, TrendingUp } from "lucide-react";
import { agrupar, arbol, calidad, evolutivoCampanas, fmtDuracion, fmtSegundos, nombreCampana } from "../utils/redesAgenciaDetalle";

const PLAT = {
  GOOGLE: { nombre: "Google", letra: "G", color: "#4285f4" },
  META: { nombre: "Meta", letra: "M", color: "#8b5cf6" },
  TIKTOK: { nombre: "TikTok", letra: "T", color: "#111827" },
  OTROS: { nombre: "Sin plataforma", letra: "?", color: "#94a3b8" },
};
const COLORES = ["#2563eb", "#f59e0b", "#16a34a", "#ef4444", "#8b5cf6", "#0891b2", "#ec4899"];
const num = (v) => (v == null ? "—" : Number(v).toLocaleString("es-EC", { maximumFractionDigits: 0 }));
const money = (v, dec = 2) => (v == null || !Number.isFinite(Number(v)) ? "—" : `$${Number(v).toLocaleString("es-EC", { minimumFractionDigits: dec, maximumFractionDigits: dec })}`);
const pctTxt = (v, dec = 1) => (v == null || !Number.isFinite(Number(v)) ? "—" : `${Number(v).toFixed(dec)}%`);
const titulo = (s) => String(s || "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const ddmm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const hhmm = (iso) => (iso ? iso.slice(11, 16) : "—");

function Seccion({ icon: Icon, titulo: t, sub, derecha, abierta = true, children }) {
  const [open, setOpen] = useState(abierta);
  return <section className="wt-card wt-seccion">
    <header className="wt-card-head wt-click" onClick={() => setOpen((v) => !v)}>
      <span className="wt-head-icon"><Icon size={17} /></span>
      <div><h3>{t}</h3>{sub && <small>{sub}</small>}</div>
      {derecha && <small className="wt-right">{derecha}</small>}
      <ChevronDown size={18} className={`wt-chev ${open ? "wt-rot" : ""}`} />
    </header>
    {open && <div className="wt-seccion-body">{children}</div>}
  </section>;
}

const PlatTag = ({ id }) => {
  const p = PLAT[id] || PLAT.OTROS;
  return <span className="wt-plat-tag" style={{ "--c": p.color }} title={p.nombre}>{p.letra}</span>;
};

const Vacio = ({ children }) => <div className="wt-hint">{children}</div>;

// ── Gráficos del período (dentro del Resumen) ──────────────────────────────
export function GraficosPeriodo({ modelo }) {
  const [vista, setVista] = useState("tendencia");
  const dist = modelo.plataformas.filter((p) => p.leads > 0).map((p) => ({ name: PLAT[p.id]?.nombre || p.id, value: p.leads, color: PLAT[p.id]?.color }));
  return <Seccion icon={BarChart3} titulo="Gráficos del periodo" sub="Tendencia 30d · Distribución por canal · Evolución mensual" abierta={false}>
    <div className="wt-seg">{[["tendencia", "Tendencia 30d"], ["distribucion", "Distribución por canal"], ["mensual", "Evolución mensual"]].map(([id, l]) =>
      <button key={id} className={vista === id ? "active" : ""} onClick={() => setVista(id)}>{l}</button>)}</div>
    {vista === "tendencia" && <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={modelo.tendencia30}><CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="etiqueta" tick={{ fontSize: 10 }} interval={2} /><YAxis yAxisId="l" tick={{ fontSize: 10 }} /><YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10 }} />
        <Tooltip formatter={(v, n) => (/Inversi/.test(n) ? money(v) : num(v))} /><Legend wrapperStyle={{ fontSize: 11 }} />
        <Area yAxisId="r" dataKey="inversion" name="Inversión ($)" fill="#cbd5e1" stroke="#94a3b8" fillOpacity={0.4} />
        <Bar yAxisId="l" dataKey="leads" name="Leads" fill="#2563eb" radius={[4, 4, 0, 0]} />
        <Line yAxisId="l" dataKey="ventas" name="Ventas" stroke="#16a34a" strokeWidth={2.5} dot={false} />
      </ComposedChart></ResponsiveContainer>}
    {vista === "distribucion" && (dist.length ? <div className="wt-two"><ResponsiveContainer width="100%" height={280}>
      <PieChart><Pie data={dist} dataKey="value" nameKey="name" innerRadius={70} outerRadius={110} paddingAngle={2}>{dist.map((d) => <Cell key={d.name} fill={d.color} />)}</Pie><Tooltip /><Legend /></PieChart>
    </ResponsiveContainer>
      <table className="wt-table"><thead><tr><th>Plataforma</th><th>Leads</th><th>%</th><th>Ventas</th><th>CVR %</th></tr></thead>
        <tbody>{modelo.plataformas.filter((p) => p.leads > 0).map((p) => <tr key={p.id}><td><PlatTag id={p.id} /> {PLAT[p.id]?.nombre}</td><td>{num(p.leads)}</td><td>{pctTxt(modelo.periodo.leads ? p.leads / modelo.periodo.leads * 100 : null)}</td><td>{num(p.ventas)}</td><td>{pctTxt(p.leads ? p.ventas / p.leads * 100 : null)}</td></tr>)}</tbody></table>
    </div> : <Vacio>No hay leads en el período.</Vacio>)}
    {vista === "mensual" && <ResponsiveContainer width="100%" height={300}>
      <ComposedChart data={modelo.mensual}><CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="etiqueta" tick={{ fontSize: 11 }} /><YAxis yAxisId="l" tick={{ fontSize: 10 }} /><YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10 }} />
        <Tooltip formatter={(v, n) => (/\$/.test(n) ? money(v) : num(v))} /><Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar yAxisId="l" dataKey="leads" name="Leads" fill="#2563eb" radius={[4, 4, 0, 0]} />
        <Bar yAxisId="l" dataKey="ventas" name="Ventas" fill="#16a34a" radius={[4, 4, 0, 0]} />
        <Line yAxisId="r" dataKey="cpl" name="CPL ($)" stroke="#f59e0b" strokeWidth={2} />
        <Line yAxisId="r" dataKey="cpv" name="CPV ($)" stroke="#ef4444" strokeWidth={2} strokeDasharray="5 4" />
      </ComposedChart></ResponsiveContainer>}
  </Seccion>;
}

// ── Consolidado diario ─────────────────────────────────────────────────────
export function Consolidado({ modelo }) {
  const [todos, setTodos] = useState(false);
  const filas = todos ? modelo.consolidado : modelo.consolidado.slice(0, 7);
  const t = modelo.consolidadoTotal;
  const celdas = (d) => <>
    <td><b>{num(d.leads)}</b></td><td className="wt-green-t">{num(d.ventas)}</td><td>{pctTxt(d.cvr)}</td>
    <td className="wt-amber-t">{pctTxt(d.eficNeg)}</td><td className="wt-green-t">{pctTxt(d.pctNeg)}</td>
    <td>{money(d.inversion)}</td><td>{money(d.cpl)}</td><td className="wt-green-t">{money(d.cNeg)}</td><td>{money(d.cpv)}</td><td className="wt-red-t">{pctTxt(d.pctAtc)}</td>
  </>;
  return <Seccion icon={CalendarDays} titulo="Consolidado Diario" sub="Eficiencia diaria — Leads únicos, ventas y costos">
    <div className="wt-table-wrap"><table className="wt-table">
      <thead><tr><th>Fecha</th><th>Leads totales</th><th>Ventas</th><th>CVR %</th><th>Efic. Neg %</th><th>% Neg</th><th>Inversión</th><th>CPL</th><th>C/Neg</th><th>CPV</th><th>% ATC</th></tr></thead>
      <tbody>{filas.map((d) => <tr key={d.fecha}><td>{ddmm(d.fecha)}</td>{celdas(d)}</tr>)}</tbody>
      <tfoot><tr><td><b>Total</b></td>{celdas(t)}</tr></tfoot>
    </table></div>
    {modelo.consolidado.length > 7 && <button className="wt-mas" onClick={() => setTodos((v) => !v)}>{todos ? "Ver menos" : `Ver ${modelo.consolidado.length - 7} más`}</button>}
  </Seccion>;
}

// ── Campañas ───────────────────────────────────────────────────────────────
function FiltroPlataforma({ valor, onChange, rows }) {
  const cuenta = (p) => (p ? rows.filter((r) => r.plataforma === p).length : rows.length);
  return <div className="wt-seg">{[["", "Todos"], ["GOOGLE", "Google"], ["META", "Meta"], ["TIKTOK", "TikTok"]].map(([id, l]) =>
    <button key={id || "todos"} className={valor === id ? "active" : ""} onClick={() => onChange(id)}>{l} <small>{num(cuenta(id))}</small></button>)}</div>;
}

const filaMetricas = (g) => <>
  <td>{num(g.leads)}</td><td>{num(g.neg)}</td><td className="wt-green-t">{pctTxt(g.pctNeg)}</td><td><b>{num(g.ventas)}</b></td>
  <td>{pctTxt(g.cvr)}</td><td className="wt-amber-t">{pctTxt(g.eficNeg)}</td><td>{pctTxt(g.pctAtc)}</td><td>{pctTxt(g.pctInn)}</td><td>{pctTxt(g.pctFc)}</td>
</>;
const cabeceraMetricas = <><th>Leads</th><th>Negociables</th><th>% Neg</th><th>Ventas</th><th>CVR %</th><th>Efic. Neg %</th><th>% ATC</th><th>% Innego.</th><th>% Sin cob.</th></>;

export function Campanas({ rows }) {
  const [plat, setPlat] = useState("");
  const [limite, setLimite] = useState(10);
  const filtradas = useMemo(() => (plat ? rows.filter((r) => r.plataforma === plat) : rows), [rows, plat]);
  const campanas = useMemo(() => agrupar(filtradas, nombreCampana), [filtradas]);
  const total = useMemo(() => ({ nombre: "Total", ...agrupar(filtradas, () => "Total")[0] }), [filtradas]);
  const evo = useMemo(() => evolutivoCampanas(filtradas), [filtradas]);
  const visibles = limite ? campanas.slice(0, limite) : campanas;
  const sinCampana = filtradas.filter((r) => !r.campana).length;
  return <>
    <Seccion icon={Megaphone} titulo="Campañas" sub="Rendimiento por campaña (utm_campaign del lead en Bitrix)">
      <div className="wt-toolbar"><FiltroPlataforma valor={plat} onChange={setPlat} rows={rows} /></div>
      {!campanas.length ? <Vacio>No hay leads para esta plataforma en el período.</Vacio> : <>
        <div className="wt-table-wrap"><table className="wt-table">
          <thead><tr><th>Campaña</th>{cabeceraMetricas}</tr></thead>
          <tbody>
            {total.leads != null && <tr className="wt-total-row"><td><b>Total</b></td>{filaMetricas(total)}</tr>}
            {visibles.map((c) => <tr key={c.nombre}><td className="wt-camp"><PlatTag id={c.plataforma} /> <span>{c.nombre}</span></td>{filaMetricas(c)}</tr>)}
          </tbody></table></div>
        <footer className="wt-table-foot">
          <div className="wt-seg wt-seg-sm"><span>Mostrar</span>{[10, 25, 50, 0].map((n) => <button key={n} className={limite === n ? "active" : ""} onClick={() => setLimite(n)}>{n || "Todas"}</button>)}</div>
          <span>{num(campanas.length)} campañas · Leads sin campaña (UTM vacío): <b>{num(sinCampana)}</b></span>
        </footer>
        <p className="wt-foot-light">Inversión, impresiones, clics y CTR por campaña no están en el ERP (la inversión llega como total diario de la agencia).</p>
      </>}
    </Seccion>
    <Seccion icon={TrendingUp} titulo="Evolutivo diario por campaña" sub="Leads día a día de las 5 campañas con más volumen" abierta={false}>
      {evo.data.length ? <ResponsiveContainer width="100%" height={300}>
        <LineChart data={evo.data}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="fecha" tickFormatter={ddmm} tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 10 }} />
          <Tooltip labelFormatter={ddmm} /><Legend wrapperStyle={{ fontSize: 10 }} />
          {evo.campanas.map((c, i) => <Line key={c} dataKey={c} name={c.length > 40 ? `${c.slice(0, 40)}…` : c} stroke={COLORES[i % COLORES.length]} strokeWidth={2} dot={false} connectNulls />)}
        </LineChart></ResponsiveContainer> : <Vacio>Sin datos.</Vacio>}
    </Seccion>
  </>;
}

// ── Calidad de leads ───────────────────────────────────────────────────────
function Kpi({ label, valor, sub }) {
  return <article className="wt-kpi-mini"><small>{label}</small><b>{valor}</b>{sub && <span>{sub}</span>}</article>;
}

export function Calidad({ rows }) {
  const [plat, setPlat] = useState("");
  const [camp, setCamp] = useState("");
  const [verMenores, setVerMenores] = useState(false);
  const [verHoras, setVerHoras] = useState(false);
  const porPlat = useMemo(() => (plat ? rows.filter((r) => r.plataforma === plat) : rows), [rows, plat]);
  const campanas = useMemo(() => agrupar(porPlat, nombreCampana), [porPlat]);
  const filtradas = useMemo(() => (camp ? porPlat.filter((r) => nombreCampana(r) === camp) : porPlat), [porPlat, camp]);
  const q = useMemo(() => calidad(filtradas), [filtradas]);
  const funnel = [["En gestión", q.funnel.gestion, "#94a3b8", "Contacto nuevo · pendiente · duplicado"], ["Oportunidad", q.funnel.oportunidad, "#3b82f6", "Seguimiento · gestión diaria · volver a llamar"], ["Cierre negativo", q.funnel.negativo, "#ef4444", "ATC · fuera de cobertura · innegociable · descarte"], ["Venta cerrada", q.funnel.venta, "#16a34a", "Venta subida"]];
  const dist = q.resultado.principales.map((e, i) => ({ name: titulo(e.etapa), value: e.n, fill: COLORES[i % COLORES.length] }));
  if (q.resultado.menoresTotal) dist.push({ name: "Otras", value: q.resultado.menoresTotal, fill: "#cbd5e1" });
  const maxHeat = Math.max(0.0001, ...q.heatmap.flatMap((d) => d.valores));

  return <div className="wt-stack">
    <Seccion icon={ShieldCheck} titulo="Calidad de Leads" sub="Tipificación y pipeline">
      <div className="wt-filtro-calidad">
        <div><h6><Filter size={12} /> Filtro de la sección</h6><p className="wt-foot-light">Aplica a toda la sección Calidad.</p></div>
        <div><small>Plataforma</small><FiltroPlataforma valor={plat} onChange={(v) => { setPlat(v); setCamp(""); }} rows={rows} /></div>
        <label><small>Campaña</small><select value={camp} onChange={(e) => setCamp(e.target.value)}><option value="">Todas las campañas ({num(porPlat.length)})</option>{campanas.map((c) => <option key={c.nombre} value={c.nombre}>{c.nombre} ({num(c.filas.length)})</option>)}</select></label>
      </div>
      {!filtradas.length ? <Vacio>No hay leads con este filtro.</Vacio> : <>
        <div className="wt-two">
          <div><h6>Resultado de leads</h6>
            <table className="wt-table"><thead><tr><th>Tipificación</th><th>Leads</th><th>% del total</th></tr></thead>
              <tbody>{q.resultado.principales.map((e) => <tr key={e.etapa}><td>{titulo(e.etapa)}</td><td>{num(e.n)}</td><td>{pctTxt(e.pct)}</td></tr>)}
                {q.resultado.menores.length > 0 && <tr className="wt-click" onClick={() => setVerMenores((v) => !v)}><td>{verMenores ? "▾" : "▸"} Ver {q.resultado.menores.length} tipif. &lt;5%</td><td>{num(q.resultado.menoresTotal)}</td><td>{pctTxt(q.resultado.menoresTotal / q.total * 100)}</td></tr>}
                {verMenores && q.resultado.menores.map((e) => <tr key={e.etapa} className="wt-sub"><td>{titulo(e.etapa)}</td><td>{num(e.n)}</td><td>{pctTxt(e.pct)}</td></tr>)}</tbody>
              <tfoot><tr><td><b>Total</b></td><td><b>{num(q.total)}</b></td><td>100%</td></tr></tfoot></table></div>
          <div><h6>Distribución por resultado</h6><ResponsiveContainer width="100%" height={240}><PieChart><Pie data={dist} dataKey="value" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={2}>{dist.map((d) => <Cell key={d.name} fill={d.fill} />)}</Pie><Tooltip /><Legend wrapperStyle={{ fontSize: 10 }} /></PieChart></ResponsiveContainer></div>
        </div>

        <h6 className="wt-sep">Calidad operativa (Bitrix)</h6>
        <div className="wt-kpi-row">
          <Kpi label="% Negociables" valor={pctTxt(q.pctNeg, 0)} sub={`${num(q.neg)} de ${num(q.leads)}`} />
          <Kpi label="% Eficiencia negociables" valor={pctTxt(q.eficNeg)} sub={`${num(q.ventas)}v · ${num(q.neg)}neg`} />
          <Kpi label="% Eficiencia total (CVR)" valor={pctTxt(q.cvr)} sub={`${num(q.ventas)}v · ${num(q.leads)}tot`} />
          <Kpi label="% En seguimiento" valor={pctTxt(q.operativa.negociables ? q.operativa.abiertos / q.operativa.negociables * 100 : null)} sub={`${num(q.operativa.abiertos)} abiertos`} />
          <Kpi label="% Descarte ejecutivo" valor={pctTxt(q.operativa.negociables ? q.operativa.descartados / q.operativa.negociables * 100 : null)} sub={`${num(q.operativa.descartados)} cerrados`} />
        </div>

        <div className="wt-two">
          <div><h6><Timer size={12} /> Ciclo de venta</h6>
            {q.ciclo.medidas ? <>
              <div className="wt-kpi-row wt-kpi-3">
                <Kpi label="Tiempo medio" valor={fmtDuracion(q.ciclo.media)} sub="lead → venta" />
                <Kpi label="Cierre rápido" valor={pctTxt(q.ciclo.rapido, 0)} sub="≤ 24 h" />
                <Kpi label="Ventana máx." valor={`${Math.ceil(q.ciclo.maxDias)} d`} sub="venta más tardía" />
              </div>
              <ResponsiveContainer width="100%" height={170}><BarChart data={q.ciclo.buckets}><XAxis dataKey="label" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 10 }} allowDecimals={false} /><Tooltip /><Bar dataKey="n" name="Ventas" fill="#16a34a" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
              <p className="wt-foot-light">{num(q.ciclo.medidas)} de {num(q.ciclo.ventas)} ventas con fecha de ingreso a VENTA SUBIDA (contactabilidad).</p>
            </> : <Vacio>Ninguna venta del filtro tiene todavía fecha de cierre en contactabilidad.</Vacio>}</div>
          <div><h6>Funnel tipificaciones (agrupado)</h6>
            {funnel.map(([label, n, color, det]) => <div className="wt-funnel" key={label}>
              <header><b>{label}</b><span>{num(n)} · {pctTxt(q.total ? n / q.total * 100 : null)}</span></header>
              <div className="wt-bar"><i style={{ width: `${q.total ? n / q.total * 100 : 0}%`, background: color }} /></div><small>{det}</small></div>)}
          </div>
        </div>

        <h6 className="wt-sep">Últimas ventas con lag</h6>
        <div className="wt-table-wrap"><table className="wt-table"><thead><tr><th>Cliente</th><th>Teléfono</th><th>Campaña</th><th>Lead → Venta</th><th>Lag</th></tr></thead>
          <tbody>{q.ciclo.ultimasVentas.map((r) => <tr key={r.id}><td>{r.nombre || "Sin nombre"}<small className="wt-muted"> · ID {r.id}</small></td><td>{r.telefono || "—"}</td><td>{nombreCampana(r)}</td>
            <td>{r.creado ? `${ddmm(r.creado)} ${hhmm(r.creado)}` : "—"} → {r.cierre ? `${ddmm(r.cierre)} ${hhmm(r.cierre)}` : "sin fecha"}</td><td><b>{fmtDuracion(r.lag)}</b></td></tr>)}</tbody></table></div>
      </>}
    </Seccion>

    {filtradas.length > 0 && <>
      <Seccion icon={Gauge} titulo="Velocidad del Pipeline" sub="Mediana de primera respuesta del asesor (contactabilidad) y tiempo hasta la venta">
        <div className="wt-kpi-row wt-kpi-3">
          <Kpi label="T. primera respuesta" valor={`${fmtSegundos(q.velocidad.mediana)} mediana`} sub={`${num(q.velocidad.medidos)} medidos · media ${fmtSegundos(q.velocidad.media)} · p90 ${fmtSegundos(q.velocidad.p90)}`} />
          <Kpi label="T. hasta la venta" valor={fmtDuracion(q.velocidad.tVentaMediana)} sub={`${num(q.ciclo.medidas)} ventas medidas`} />
          <div className="wt-sla">{q.velocidad.sla.map((s) => <div key={s.label}><small>{s.label}</small><b>{pctTxt(s.pct)}</b><span>{num(s.n)} de {num(q.velocidad.medidos)}</span></div>)}</div>
        </div>
        <table className="wt-table"><thead><tr><th>Canal</th><th>T. respuesta</th><th>T. hasta venta</th><th>Medidos</th></tr></thead>
          <tbody>{q.velocidad.porCanal.map((c) => <tr key={c.canal}><td>{c.canal}</td><td>{fmtSegundos(c.tResp)}</td><td>{fmtDuracion(c.tVenta)}</td><td>{num(c.medidos)}</td></tr>)}</tbody></table>
      </Seccion>

      <Seccion icon={Clock} titulo="Conversión por Hora" sub="Cuándo entran los leads (barras) vs cuándo se cierran las ventas (línea)">
        <div className="wt-kpi-row">
          <Kpi label="Hora pico ingreso" valor={q.picoIngreso.etiqueta} sub={`${num(q.picoIngreso.leads)} leads`} />
          <Kpi label="Hora pico cierre" valor={q.picoCierre.ventas ? q.picoCierre.etiqueta : "—"} sub={`${num(q.picoCierre.ventas)} ventas`} />
          <Kpi label="Total ingresos" valor={num(q.leads)} sub="en el periodo" />
          <Kpi label="Ventas cerradas" valor={num(q.horas.reduce((a, h) => a + h.ventas, 0))} sub="con fecha de cierre" />
        </div>
        <ResponsiveContainer width="100%" height={260}><ComposedChart data={q.horas}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="etiqueta" tick={{ fontSize: 10 }} interval={1} /><YAxis yAxisId="l" tick={{ fontSize: 10 }} /><YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar yAxisId="l" dataKey="leads" name="Leads" fill="#93c5fd" radius={[3, 3, 0, 0]} /><Line yAxisId="r" dataKey="ventas" name="Ventas" stroke="#16a34a" strokeWidth={2.5} dot={false} /></ComposedChart></ResponsiveContainer>
        <button className="wt-mas" onClick={() => setVerHoras((v) => !v)}>{verHoras ? "Ocultar tabla" : "Ver tabla detalle por hora"}</button>
        {verHoras && <table className="wt-table"><thead><tr><th>Hora</th><th>Leads</th><th>Ventas</th></tr></thead><tbody>{q.horas.filter((h) => h.leads || h.ventas).map((h) => <tr key={h.hora}><td>{h.etiqueta}</td><td>{num(h.leads)}</td><td>{num(h.ventas)}</td></tr>)}</tbody></table>}
      </Seccion>

      <Seccion icon={CalendarDays} titulo="Mapa de calor de leads" sub="Promedio de leads que entran por día de la semana y hora del día">
        <div className="wt-heat-wrap"><table className="wt-heat"><thead><tr><th />{Array.from({ length: 24 }, (_, h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{q.heatmap.map((d) => <tr key={d.dia}><th>{d.dia}</th>{d.valores.map((v, h) => <td key={h} title={`${d.dia} ${h}:00 · ${v.toFixed(1)} leads/día`} style={{ background: v ? `rgba(37,99,235,${0.08 + 0.85 * v / maxHeat})` : "#f8fafc", color: v / maxHeat > 0.55 ? "#fff" : "#334155" }}>{v ? v.toFixed(v < 10 ? 1 : 0) : ""}</td>)}</tr>)}</tbody></table></div>
      </Seccion>

      <Seccion icon={Target} titulo="Análisis por Canal" sub="Leads y ventas por canal de entrada (deducido del origen de Bitrix)">
        <div className="wt-table-wrap"><table className="wt-table"><thead><tr><th>Canal</th><th>% Total</th>{cabeceraMetricas}</tr></thead>
          <tbody>{q.porCanal.map((c) => <tr key={c.nombre}><td>{c.nombre}</td><td>{pctTxt(q.leads ? c.leads / q.leads * 100 : null)}</td>{filaMetricas(c)}</tr>)}</tbody></table></div>
        <h6 className="wt-sep">Rendimiento por canal de entrada (origen en Bitrix)</h6>
        <div className="wt-table-wrap"><table className="wt-table"><thead><tr><th>Origen</th><th>Leads</th><th>Ventas</th><th>CVR %</th><th>ATC</th><th>% ATC</th></tr></thead>
          <tbody>{q.porOrigen.map((o) => <tr key={o.nombre}><td>{o.nombre}</td><td>{num(o.leads)}</td><td>{num(o.ventas)}</td><td>{pctTxt(o.cvr)}</td><td>{num(o.atc)}</td><td>{pctTxt(o.pctAtc)}</td></tr>)}</tbody></table></div>
      </Seccion>
    </>}
  </div>;
}

// ── Insights por plataforma (Google: campaña ▸ palabra clave; Meta: campaña ▸ conjunto)
function Insights({ rows, plataforma, icon, tituloSec, sub, nivel, etiquetaNivel, vacioNivel, nota }) {
  const filas = useMemo(() => rows.filter((r) => r.plataforma === plataforma), [rows, plataforma]);
  const datos = useMemo(() => arbol(filas, nivel, vacioNivel), [filas, nivel, vacioNivel]);
  const [abiertos, setAbiertos] = useState(() => new Set());
  const [vista, setVista] = useState("arbol");
  const horas = useMemo(() => calidad(filas).horas, [filas]);
  const toggle = (k) => setAbiertos((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return <Seccion icon={icon} titulo={tituloSec} sub={sub}>
    {!filas.length ? <Vacio>No hay leads identificados como {PLAT[plataforma].nombre} en el período. La plataforma se deduce del origen y de los UTM del lead.</Vacio> : <>
      <div className="wt-toolbar">
        <div className="wt-seg">{[["arbol", etiquetaNivel], ["hora", "Por hora"]].map(([id, l]) => <button key={id} className={vista === id ? "active" : ""} onClick={() => setVista(id)}>{l}</button>)}</div>
        {vista === "arbol" && <div className="wt-seg wt-seg-sm"><button onClick={() => setAbiertos(new Set(datos.map((c) => c.nombre)))}>Expandir todo</button><button onClick={() => setAbiertos(new Set())}>Contraer</button></div>}
      </div>
      <p className="wt-foot-light">{nota}</p>
      {vista === "arbol" ? <div className="wt-table-wrap"><table className="wt-table">
        <thead><tr><th>Campaña ▸ {etiquetaNivel.toLowerCase()}</th>{cabeceraMetricas}</tr></thead>
        <tbody>{datos.map((c) => <Fragment key={c.nombre}>
          <tr className="wt-click wt-parent" onClick={() => toggle(c.nombre)}><td>{abiertos.has(c.nombre) ? <ChevronDown size={13} /> : <ChevronRight size={13} />} <b>{c.nombre}</b></td>{filaMetricas(c)}</tr>
          {abiertos.has(c.nombre) && c.hijos.map((h) => <tr key={`${c.nombre}|${h.nombre}`} className="wt-sub"><td>{h.nombre}</td>{filaMetricas(h)}</tr>)}
        </Fragment>)}</tbody></table></div>
        : <ResponsiveContainer width="100%" height={260}><ComposedChart data={horas}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="etiqueta" tick={{ fontSize: 10 }} interval={1} /><YAxis yAxisId="l" tick={{ fontSize: 10 }} /><YAxis yAxisId="r" orientation="right" tick={{ fontSize: 10 }} /><Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar yAxisId="l" dataKey="leads" name="Leads" fill={PLAT[plataforma].color} radius={[3, 3, 0, 0]} /><Line yAxisId="r" dataKey="ventas" name="Ventas (hora de cierre)" stroke="#16a34a" strokeWidth={2} dot={false} /></ComposedChart></ResponsiveContainer>}
      <p className="wt-foot-light">Impresiones, clics, coste{plataforma === "META" ? " y frecuencia" : ", search terms y dispositivos"} vienen de la API de {PLAT[plataforma].nombre} y no están en el ERP.</p>
    </>}
  </Seccion>;
}

export function InsightsGoogle({ rows }) {
  return <Insights rows={rows} plataforma="GOOGLE" icon={MousePointerClick} tituloSec="Insights Google Ads" sub="Palabras clave · Horario"
    nivel="termino" etiquetaNivel="Palabras clave" vacioNivel="(sin palabra clave)"
    nota="Campaña ▸ palabra clave (utm_term del lead) · Leads y ventas del lead en Bitrix · ATC / Innego / Sin cob en % sobre los leads de la fila." />;
}

export function InsightsMeta({ rows }) {
  return <Insights rows={rows} plataforma="META" icon={Target} tituloSec="Insights Meta" sub="Campaña · Conjunto de anuncios"
    nivel="conjunto" etiquetaNivel="Conjuntos" vacioNivel="(sin conjunto)"
    nota="Campaña ▸ conjunto de anuncios (utm_content del lead) · Los leads que no traen la referencia (p. ej. WhatsApp orgánico) quedan en (sin conjunto)." />;
}
