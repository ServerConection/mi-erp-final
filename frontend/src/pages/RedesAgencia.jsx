import { createElement, useEffect, useMemo, useState } from "react";
import { BarChart3, CalendarDays, ChevronDown, Download, Filter, LayoutDashboard, Megaphone, MousePointerClick, RefreshCw, Search, ShieldCheck, Target, Users } from "lucide-react";
import "./RedesAgencia.css";
import RedesAgenciaResumen from "./RedesAgenciaResumen";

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
const number = value => n(value).toLocaleString("es-EC", { maximumFractionDigits: 0 });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Guayaquil" }).format(new Date());
const firstOfMonth = () => `${today().slice(0, 8)}01`;
const shiftDays = (iso, days) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const previousMonth = () => {
  const start = new Date(`${firstOfMonth()}T12:00:00Z`); start.setUTCMonth(start.getUTCMonth() - 1);
  const from = start.toISOString().slice(0, 10);
  return { from, to: shiftDays(firstOfMonth(), -1) };
};
// Atajos de período, igual que WinTracker.
const PRESETS = [
  ["hoy", "Hoy", () => ({ from: today(), to: today() })],
  ["ayer", "Ayer", () => ({ from: shiftDays(today(), -1), to: shiftDays(today(), -1) })],
  ["7d", "7d", () => ({ from: shiftDays(today(), -6), to: today() })],
  ["30d", "30d", () => ({ from: shiftDays(today(), -29), to: today() })],
  ["mes", "Mes", () => ({ from: firstOfMonth(), to: today() })],
  ["ant", "Ant.", previousMonth],
];
const nombreAgencia = agency => `${agency[0]}${agency.slice(1).toLowerCase()}`;
const headers = () => ({ Authorization: `Bearer ${localStorage.getItem("token") || ""}` });
const getJson = async (url, signal) => {
  const response = await fetch(url, { headers: headers(), signal, cache: "no-store" });
  const payload = await response.json();
  if (!response.ok || !payload.success) throw new Error(payload.message || "No fue posible cargar el reporte");
  return payload;
};

function Empty({ children }) {
  return <div className="ra-empty"><BarChart3 size={32} /><b>Sin datos para mostrar</b><span>{children}</span></div>;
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
  // Una agencia a la vez (como WinTracker).
  const [agency, setAgency] = useState("ARTS");
  const selected = useMemo(() => [agency], [agency]);
  const [tab, setTab] = useState("resumen");
  const [refresh, setRefresh] = useState(0);
  const [totalLeads, setTotalLeads] = useState(null);

  const activePreset = PRESETS.find(([, , range]) => { const r = range(); return r.from === dates.from && r.to === dates.to; })?.[0];
  const applyPreset = range => { const r = range(); setDraft(r); setDates(r); };

  return <main className="ra-wintracker">
    <div className="ra-win-shell">
      <aside className="ra-win-sidebar">
        <span className="ra-section-label">Dashboard</span>
        <nav>{TABS.map(([id, label, Icon]) => <button key={id} onClick={() => setTab(id)} className={tab === id ? "active" : ""}>{createElement(Icon, { size: 18 })}<span>{label}</span></button>)}</nav>
        <span className="ra-section-label ra-management">Gestión</span>
        <button className={`ra-side-leads ${tab === "leads" ? "active" : ""}`} onClick={() => setTab("leads")}><Users size={18}/><span>Leads</span><b>{totalLeads == null ? "…" : number(totalLeads)}</b></button>
        <footer>‹ <span>Colapsar</span></footer>
      </aside>
      <section className="ra-page">
        <section className="ra-report-header">
          <div className="ra-report-title"><span className="ra-company-logo">N</span><div><label className="ra-agency-select ra-agency-inline"><select value={agency} onChange={e => setAgency(e.target.value)} aria-label="Agencia">{AGENCIAS.map(a => <option key={a} value={a}>Netlife - {nombreAgencia(a)}</option>)}</select><ChevronDown size={14} /></label><p><CalendarDays size={13}/>{dates.from} — {dates.to}</p></div></div>
          <div className="ra-date-card"><div className="ra-periodos">{PRESETS.map(([id, label, range]) => <button key={id} className={activePreset === id ? "active" : ""} onClick={() => applyPreset(range)}>{label}</button>)}</div><label>Desde<input type="date" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} /></label><label>Hasta<input type="date" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} /></label><button disabled={draft.from > draft.to} onClick={() => setDates(draft)}><Filter size={15} /> Aplicar</button><button className="ra-icon-button" onClick={() => setRefresh(v => v + 1)} title="Actualizar"><RefreshCw size={17} /></button></div>
          <div className="ra-report-status"><RefreshCw size={13}/><span>Datos actualizados hasta {dates.to}</span></div>
        </section>
        {tab === "leads"
          ? <LeadsPanel dates={dates} agencies={selected} />
          : <RedesAgenciaResumen agencia={agency} dates={dates} refresh={refresh} tab={tab} onTotalLeads={setTotalLeads} />}
      </section>
    </div>
  </main>;
}
