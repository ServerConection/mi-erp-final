import { createElement, useCallback, useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BadgeDollarSign, BarChart3, CalendarDays, CheckCircle2, ChevronDown, CircleDollarSign, Download, Filter, LayoutDashboard, Megaphone, Moon, MousePointerClick, RefreshCw, Search, ShieldCheck, ShoppingCart, Target, Users } from "lucide-react";
import "./RedesAgencia.css";

const API = import.meta.env.VITE_API_URL;
const AGENCIAS = ["ARTS", "VELSA", "VIDIKA"];
const COLORS = { ARTS: "#2563eb", VELSA: "#10b981", VIDIKA: "#f59e0b" };
const TABS = [
  ["resumen", "Resumen", LayoutDashboard],
  ["consolidado", "Consolidado", BarChart3],
  ["campanas", "Campañas", Megaphone],
  ["calidad", "Calidad", ShieldCheck],
  ["google", "Google Ads", MousePointerClick],
  ["meta", "Insights Meta", Target],
];
const n = value => Number(value || 0);
const sum = (rows, key) => rows.reduce((acc, row) => acc + n(row[key]), 0);
const money = value => `$${n(value).toLocaleString("es-EC", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const number = value => n(value).toLocaleString("es-EC", { maximumFractionDigits: 0 });
const pct = value => `${n(value).toFixed(1)}%`;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil" }).format(new Date());
const firstOfMonth = () => `${today().slice(0, 8)}01`;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token") || ""}` });
const getJson = async (url, signal) => {
  const response = await fetch(url, { headers: headers(), signal, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok || !payload.success) throw new Error(payload.message || "No fue posible cargar el reporte");
  return payload;
};
const canonical = value => {
  const v = String(value || "").trim().toUpperCase();
  if (v === "ARST" || v.startsWith("ARTS")) return "ARTS";
  if (v.startsWith("VIDIKA")) return "VIDIKA";
  if (v.startsWith("VELSA")) return "VELSA";
  return v;
};
const dateKey = value => String(value || "").slice(0, 10);

function Kpi({ icon: Icon, label, value, detail, tone = "blue" }) {
  return <article className={`ra-kpi ra-${tone}`}>
    <span className="ra-kpi-icon">{createElement(Icon, { size: 20 })}</span>
    <div><small>{label}</small><strong>{value}</strong>{detail && <span>{detail}</span>}</div>
  </article>;
}

function Empty({ children }) {
  return <div className="ra-empty"><BarChart3 size={32} /><b>Sin datos para mostrar</b><span>{children}</span></div>;
}

function AgencyCards({ agencies }) {
  return <div className="ra-agency-grid">{agencies.map(a => {
    const efficiency = a.leads ? a.negotiables / a.leads * 100 : 0;
    const conversion = a.negotiables ? a.sales / a.negotiables * 100 : 0;
    return <article className="ra-agency-card" key={a.agency} style={{ "--agency": COLORS[a.agency] }}>
      <header><div><span className="ra-agency-dot" /> <b>{a.agency}</b></div><span>{pct(a.share)} del total</span></header>
      <div className="ra-progress"><i style={{ width: `${Math.min(a.share, 100)}%` }} /></div>
      <div className="ra-agency-metrics">
        <div><b>{number(a.leads)}</b><span>Leads</span></div><div><b>{number(a.negotiables)}</b><span>Negociables</span></div>
        <div><b>{number(a.sales)}</b><span>Ventas</span></div><div><b>{money(a.investment)}</b><span>Inversión</span></div>
      </div>
      <footer><span>Efectividad <b>{pct(efficiency)}</b></span><span>Conversión <b>{pct(conversion)}</b></span><span>CPL <b>{a.leads ? money(a.investment / a.leads) : "—"}</b></span></footer>
    </article>;
  })}</div>;
}

function CampaignTable({ rows, platform }) {
  const filtered = platform ? rows.filter(row => String(row.campaign).toUpperCase().includes(platform)) : rows;
  if (!filtered.length) return <Empty>{platform ? `No hay campañas identificadas como ${platform} en este período. La estructura queda preparada para recibir esas variables.` : "No existen campañas en el rango seleccionado."}</Empty>;
  return <div className="ra-table-wrap"><table className="ra-table"><thead><tr><th>Agencia</th><th>Campaña / origen</th><th>Leads</th><th>Negociables</th><th>Ventas</th><th>Efectividad</th><th>Conversión</th></tr></thead>
    <tbody>{filtered.map((r, index) => <tr key={`${r.agency}-${r.campaign}-${index}`}><td><span className="ra-pill" style={{ "--pill": COLORS[r.agency] }}>{r.agency}</span></td><td><b>{r.campaign}</b></td><td>{number(r.leads)}</td><td>{number(r.negotiables)}</td><td>{number(r.sales)}</td><td>{pct(r.leads ? r.negotiables / r.leads * 100 : 0)}</td><td>{pct(r.negotiables ? r.sales / r.negotiables * 100 : 0)}</td></tr>)}</tbody></table></div>;
}

function LeadsPanel({ dates, agencies }) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ fechaDesde: dates.from, fechaHasta: dates.to, canales: agencies.join(","), page: String(page), limit: "10" });
    if (query) params.set("search", query);
    if (status) params.set("estado", status);
    queueMicrotask(() => { if (!controller.signal.aborted) { setLoading(true); setError(""); } });
    getJson(`${API}/api/redes/leads?${params}`, controller.signal)
      .then(payload => { setRows(payload.data || []); setTotal(n(payload.total)); setPages(n(payload.pages) || 1); })
      .catch(e => { if (e.name !== "AbortError") setError(e.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [dates, agencies, page, query, status]);

  const states = useMemo(() => [...new Set(rows.map(row => row.estado).filter(Boolean))].sort(), [rows]);
  const submitSearch = event => { event.preventDefault(); setPage(1); setQuery(search.trim()); };
  const exportCsv = () => {
    const cells = value => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const csv = [["Lead","Teléfono","Agencia","Canal","Campaña","Estado","Fecha"], ...rows.map(r => [r.nombre,r.telefono,r.agencia,r.canal,r.campana,r.estado,r.fecha])].map(line => line.map(cells).join(",")).join("\n");
    const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: "text/csv" })); link.download = `leads-agencia-${dates.from}-${dates.to}.csv`; link.click(); URL.revokeObjectURL(link.href);
  };

  return <section className="ra-leads-panel">
    <header><div><span className="ra-kpi-icon"><Users size={20}/></span><div><h2>Leads recientes</h2><p>Consultas de clientes en tiempo real</p></div></div><ChevronDown size={17}/></header>
    <div className="ra-leads-tools"><form onSubmit={submitSearch}><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar y pulsa Enter" /></form><select value={status} onChange={e => { setPage(1); setStatus(e.target.value); }}><option value="">Estado: Todos</option>{states.map(s => <option key={s} value={s}>{s}</option>)}</select><button onClick={exportCsv}><Download size={15}/> Exportar</button></div>
    {error && <div className="ra-error">{error}</div>}
    <div className="ra-table-wrap"><table className="ra-table ra-leads-table"><thead><tr><th>Lead</th><th>Teléfono</th><th>Agencia</th><th>Canal</th><th>Campaña</th><th>Estado</th><th>Fecha</th></tr></thead><tbody>
      {!loading && rows.map(row => <tr key={`${row.agencia}-${row.bitrix_id}`}><td><b>{row.nombre}</b><small>ID neg. {row.bitrix_id}</small></td><td>{row.telefono}</td><td><span className="ra-pill" style={{ "--pill": COLORS[row.agencia] || "#64748b" }}>{row.agencia}</span></td><td><span className="ra-channel">◉ {row.canal}</span></td><td>{row.campana}</td><td><span className="ra-status">{row.estado || "SIN ESTADO"}</span></td><td>{new Date(row.fecha).toLocaleString("es-EC", { timeZone: "America/Guayaquil", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</td></tr>)}
      {!loading && !rows.length && <tr><td colSpan="7"><Empty>No se encontraron leads con los filtros seleccionados.</Empty></td></tr>}
    </tbody></table>{loading && <div className="ra-loading"><RefreshCw className="ra-spin"/> Cargando leads…</div>}</div>
    <footer><span>Mostrando {rows.length} de {number(total)}</span><div><button disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Ant.</button><b>{page} / {pages}</b><button disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Sig.</button></div></footer>
  </section>;
}

export default function RedesAgencia() {
  const [dates, setDates] = useState({ from: firstOfMonth(), to: today() });
  const [draft, setDraft] = useState({ from: firstOfMonth(), to: today() });
  const [selected, setSelected] = useState(AGENCIAS);
  const [tab, setTab] = useState("resumen");
  const [data, setData] = useState({ novo: [], novoCampaigns: [], velsa: null, velsaCampaigns: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  const load = useCallback(signal => {
    setLoading(true); setError("");
    const query = new URLSearchParams({ fechaDesde: dates.from, fechaHasta: dates.to });
    const novoSelected = selected.filter(a => a !== "VELSA");
    const velsaSelected = selected.includes("VELSA") ? ["VELSA"] : [];
    const novoQuery = new URLSearchParams(query); const velsaQuery = new URLSearchParams(query);
    novoQuery.set("canales", novoSelected.join(",")); velsaQuery.set("canales", velsaSelected.join(","));
    const disabledNovo = !novoSelected.length, disabledVelsa = !velsaSelected.length;
    Promise.all([
      disabledNovo ? { data: [] } : getJson(`${API}/api/redes/monitoreo-redes?${novoQuery}`, signal),
      disabledNovo ? { canales: [] } : getJson(`${API}/api/redes/monitoreo-metas?${novoQuery}`, signal),
      disabledVelsa ? { totales: {}, porCanal: [], data: [] } : getJson(`${API}/api/redes-velsa/monitoreo?${velsaQuery}`, signal),
      disabledVelsa ? { data: [] } : getJson(`${API}/api/redes-velsa/campanas?${velsaQuery}`, signal),
    ]).then(([novo, campaigns, velsa, vCampaigns]) => setData({ novo: novo.data || [], novoCampaigns: campaigns.canales || [], velsa, velsaCampaigns: vCampaigns.data || [] }))
      .catch(e => { if (e.name !== "AbortError") setError(e.message); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
  }, [dates, selected]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) load(controller.signal); });
    return () => controller.abort();
  }, [load, refresh]);

  const model = useMemo(() => {
    const byAgency = Object.fromEntries(AGENCIAS.map(agency => [agency, { agency, leads: 0, negotiables: 0, sales: 0, investment: 0, atc: 0, discarded: 0 }]));
    const daily = {};
    for (const row of data.novo) {
      const agency = canonical(row.canal_publicidad || row.canal_inversion); if (!byAgency[agency]) continue;
      const leads = n(row.n_leads), negotiables = n(row.negociables), sales = n(row.venta_subida_bitrix), investment = n(row.inversion_usd);
      Object.assign(byAgency[agency], { leads: byAgency[agency].leads + leads, negotiables: byAgency[agency].negotiables + negotiables, sales: byAgency[agency].sales + sales, investment: byAgency[agency].investment + investment, atc: byAgency[agency].atc + n(row.atc_soporte), discarded: byAgency[agency].discarded + n(row.innegociable) + n(row.fuera_cobertura) });
      const day = dateKey(row.fecha); daily[day] ||= { date: day, leads: 0, sales: 0, investment: 0 }; daily[day].leads += leads; daily[day].sales += sales; daily[day].investment += investment;
    }
    for (const row of data.velsa?.porCanal || []) {
      const agency = canonical(row.canal_publicidad); if (agency !== "VELSA") continue;
      byAgency.VELSA.leads += n(row.n_leads); byAgency.VELSA.negotiables += n(row.gestionables); byAgency.VELSA.sales += n(row.venta_subida); byAgency.VELSA.investment += n(row.inversion); byAgency.VELSA.atc += n(row.atc); byAgency.VELSA.discarded += n(row.descartados);
    }
    for (const row of data.velsa?.data || []) { const day = dateKey(row.fecha); daily[day] ||= { date: day, leads: 0, sales: 0, investment: 0 }; daily[day].leads += n(row.n_leads); daily[day].sales += n(row.venta_subida); }
    const agencies = selected.map(a => byAgency[a]); const totals = { leads: sum(agencies, "leads"), negotiables: sum(agencies, "negotiables"), sales: sum(agencies, "sales"), investment: sum(agencies, "investment"), atc: sum(agencies, "atc"), discarded: sum(agencies, "discarded") };
    agencies.forEach(a => { a.share = totals.leads ? a.leads / totals.leads * 100 : 0; });
    const campaigns = [
      ...data.novoCampaigns.flatMap(group => (group.lineas || []).map(line => ({ agency: canonical(group.canal), campaign: line.origen, leads: n(line.total_leads), negotiables: n(line.leads_calidad), sales: n(line.venta_subida) }))),
      ...data.velsaCampaigns.map(line => ({ agency: "VELSA", campaign: line.campana, leads: n(line.n_leads), negotiables: n(line.gestionables), sales: n(line.venta_subida) })),
    ].filter(row => selected.includes(row.agency)).sort((a, b) => b.leads - a.leads);
    return { agencies, totals, campaigns, daily: Object.values(daily).sort((a, b) => a.date.localeCompare(b.date)) };
  }, [data, selected]);

  const daysTotal = Math.max(1, Math.round((new Date(`${dates.to}T12:00:00`) - new Date(`${dates.from}T12:00:00`)) / 86400000) + 1);
  const daysWithData = Math.max(1, new Set(model.daily.filter(d => d.leads || d.investment).map(d => d.date)).size);
  const projectionFactor = daysTotal / daysWithData;
  const toggle = agency => setSelected(prev => prev.includes(agency) ? (prev.length === 1 ? prev : prev.filter(a => a !== agency)) : [...prev, agency]);

  const agencyValue = selected.length === AGENCIAS.length ? "TODAS" : selected.length === 1 ? selected[0] : "VARIAS";
  const chooseAgency = event => setSelected(event.target.value === "TODAS" ? AGENCIAS : [event.target.value]);

  return <main className="ra-wintracker">
    <header className="ra-win-topbar">
      <div className="ra-brand"><span>W</span><b>Win<span>tracker</span></b></div>
      <label className="ra-agency-select"><span className="ra-company-mark">N</span><select value={agencyValue === "VARIAS" ? "TODAS" : agencyValue} onChange={chooseAgency}><option value="TODAS">Netlife - Todas</option>{AGENCIAS.map(a => <option key={a} value={a}>Netlife - {a[0]}{a.slice(1).toLowerCase()}</option>)}</select><ChevronDown size={14} /></label>
      <div className="ra-win-user"><Moon size={18}/><i>DE</i><span><b>Desarrollo</b><small>ADMIN</small></span><ChevronDown size={14}/></div>
    </header>
    <div className="ra-win-shell">
      <aside className="ra-win-sidebar">
        <span className="ra-section-label">Dashboard</span>
        <nav>{TABS.map(([id, label, Icon]) => <button key={id} onClick={() => setTab(id)} className={tab === id ? "active" : ""}>{createElement(Icon, { size: 18 })}<span>{label}</span></button>)}</nav>
        <span className="ra-section-label ra-management">Gestión</span>
        <button className={`ra-side-leads ${tab === "leads" ? "active" : ""}`} onClick={() => setTab("leads")}><Users size={18}/><span>Leads</span><b>{number(model.totals.leads)}</b></button>
        <footer>‹ <span>Colapsar</span></footer>
      </aside>
      <section className="ra-page">
        <section className="ra-report-header">
          <div className="ra-report-title"><span className="ra-company-logo">N</span><div><h1>{agencyValue === "TODAS" || agencyValue === "VARIAS" ? "Netlife - Agencias" : `Netlife - ${agencyValue[0]}${agencyValue.slice(1).toLowerCase()}`}</h1><p><CalendarDays size={13}/>{dates.from} — {dates.to}</p></div></div>
          <div className="ra-date-card"><label>Desde<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label><label>Hasta<input type="date" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label><button disabled={draft.from > draft.to} onClick={() => setDates(draft)}><Filter size={15} /> Aplicar</button><button className="ra-icon-button" onClick={() => setRefresh(v => v + 1)} title="Actualizar"><RefreshCw size={17} className={loading ? "ra-spin" : ""} /></button></div>
          <div className="ra-report-status"><RefreshCw size={13}/><span>Datos actualizados hasta {dates.to}</span></div>
        </section>

        <section className="ra-filter"><b>Agencia</b>{AGENCIAS.map(a => <button key={a} onClick={() => toggle(a)} className={selected.includes(a) ? "active" : ""} style={{ "--agency": COLORS[a] }}><i />{a}</button>)}<span>Período activo: <b>{dates.from} — {dates.to}</b></span></section>
    {error && <div className="ra-error">{error}</div>}
    {loading && <div className="ra-loading"><RefreshCw className="ra-spin" /> Actualizando indicadores…</div>}

    {!loading && tab === "resumen" && <>
      <section className="ra-kpis"><Kpi icon={Users} label="Leads totales" value={number(model.totals.leads)} detail={`${number(model.totals.negotiables)} negociables`} /><Kpi icon={CircleDollarSign} label="Inversión" value={money(model.totals.investment)} detail={model.totals.leads ? `${money(model.totals.investment / model.totals.leads)} por lead` : "Sin CPL"} tone="gold" /><Kpi icon={CheckCircle2} label="Efectividad" value={pct(model.totals.leads ? model.totals.negotiables / model.totals.leads * 100 : 0)} detail="Negociables / leads" tone="green" /><Kpi icon={ShoppingCart} label="Ventas" value={number(model.totals.sales)} detail={`${pct(model.totals.negotiables ? model.totals.sales / model.totals.negotiables * 100 : 0)} conversión`} tone="violet" /><Kpi icon={BadgeDollarSign} label="Costo por venta" value={model.totals.sales ? money(model.totals.investment / model.totals.sales) : "—"} detail="Inversión / ventas" tone="cyan" /></section>
      <section className="ra-projection"><header><div><span>Proyección del período</span><h2>Al ritmo actual cerrarías con ~{number(model.totals.leads * projectionFactor)} leads y ~{number(model.totals.sales * projectionFactor)} ventas.</h2></div><small>{daysWithData} días con datos de {daysTotal}</small></header><div><article><span>Leads proyectados</span><b>{number(model.totals.leads * projectionFactor)}</b></article><article><span>Inversión proyectada</span><b>{money(model.totals.investment * projectionFactor)}</b></article><article><span>Ventas proyectadas</span><b>{number(model.totals.sales * projectionFactor)}</b></article><article><span>CPL actual</span><b>{model.totals.leads ? money(model.totals.investment / model.totals.leads) : "—"}</b></article></div><p>Estimación lineal con los días que poseen datos dentro del rango; no constituye una previsión garantizada.</p></section>
      <AgencyCards agencies={model.agencies} />
    </>}

    {!loading && tab === "consolidado" && <div className="ra-two-cols"><section className="ra-panel"><h2>Volumen por agencia</h2><ResponsiveContainer width="100%" height={330}><BarChart data={model.agencies}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="agency" /><YAxis /><Tooltip /><Legend /><Bar dataKey="leads" name="Leads" radius={[6,6,0,0]}>{model.agencies.map(a => <Cell key={a.agency} fill={COLORS[a.agency]} />)}</Bar><Bar dataKey="sales" name="Ventas" fill="#7c3aed" radius={[6,6,0,0]} /></BarChart></ResponsiveContainer></section><section className="ra-panel"><h2>Tendencia diaria</h2><ResponsiveContainer width="100%" height={330}><LineChart data={model.daily}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="date" tickFormatter={v => v.slice(5)} /><YAxis /><Tooltip /><Legend /><Line dataKey="leads" name="Leads" stroke="#2563eb" strokeWidth={3} dot={false} /><Line dataKey="sales" name="Ventas" stroke="#10b981" strokeWidth={3} dot={false} /></LineChart></ResponsiveContainer></section></div>}
    {!loading && tab === "campanas" && <section className="ra-panel"><header className="ra-panel-title"><div><span>Detalle operativo</span><h2>Campañas y orígenes</h2></div><b>{model.campaigns.length} campañas</b></header><CampaignTable rows={model.campaigns} /></section>}
    {!loading && tab === "calidad" && <div className="ra-two-cols"><section className="ra-panel"><h2>Calidad por agencia</h2><ResponsiveContainer width="100%" height={330}><BarChart data={model.agencies}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="agency" /><YAxis /><Tooltip /><Legend /><Bar dataKey="negotiables" name="Negociables" fill="#10b981" /><Bar dataKey="atc" name="ATC / soporte" fill="#ef4444" /><Bar dataKey="discarded" name="Descartados" fill="#f59e0b" /></BarChart></ResponsiveContainer></section><section className="ra-panel"><h2>Composición global</h2><ResponsiveContainer width="100%" height={330}><PieChart><Pie data={[{name:"Negociables",value:model.totals.negotiables},{name:"No negociables",value:Math.max(0,model.totals.leads-model.totals.negotiables)}]} dataKey="value" innerRadius={75} outerRadius={115} paddingAngle={3}><Cell fill="#10b981"/><Cell fill="#e2e8f0"/></Pie><Tooltip/><Legend/></PieChart></ResponsiveContainer></section></div>}
    {!loading && tab === "google" && <section className="ra-panel"><header className="ra-panel-title"><div><span>Plataforma</span><h2>Google Ads</h2></div></header><CampaignTable rows={model.campaigns} platform="GOOGLE" /></section>}
    {!loading && tab === "meta" && <section className="ra-panel"><header className="ra-panel-title"><div><span>Plataforma</span><h2>Insights Meta</h2></div></header><CampaignTable rows={model.campaigns.filter(r => /META|FACEBOOK|INSTAGRAM/.test(String(r.campaign).toUpperCase()))} /></section>}
    {tab === "leads" && <LeadsPanel dates={dates} agencies={selected} />}
      </section>
    </div>
    <footer className="ra-win-footer"><b>Wintracker</b><span>Powered by Novo Core ERP · 2026</span><div>Privacidad&nbsp;&nbsp;&nbsp; Términos&nbsp;&nbsp;&nbsp; Soporte</div></footer>
  </main>;
}
