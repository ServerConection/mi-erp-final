// Backoffice · Informe diario Netlife
// - Submódulo para cargar el Excel INF_VENTAS_DIARIA_DISTRIBUIDORES (cada carga
//   reemplaza a la anterior) y ver el reporte de cartera en mora.
// - Hook + modal de alertas que usa la tabla de Registros.
import { useCallback, useEffect, useRef, useState } from "react";
import * as XLSX from "xlsx";

const API = import.meta.env.VITE_API_URL;
const BASE = `${API}/api/backoffice-informe-netlife`;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("token")}` });

const money = (n) => `$${Number(n || 0).toLocaleString("es-EC", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (n) => (n === null || n === undefined ? "—" : `${Number(n).toFixed(2)}%`);
const fechaHora = (v) => (v ? new Date(v).toLocaleString("es-EC", { timeZone: "America/Guayaquil" }) : "—");

// ─── Hook de alertas (lo usa Registros) ─────────────────────────────────────
export function useAlertasInformeNetlife() {
  const [alertas, setAlertas] = useState({});
  const [biometrico, setBiometrico] = useState({});
  const [carga, setCarga] = useState(null);
  const recargar = useCallback(async () => {
    try {
      const res = await fetch(`${BASE}/alertas`, { headers: auth() });
      const json = await res.json();
      if (!json.success) return;
      setAlertas(json.data?.alertas || {});
      setBiometrico(json.data?.biometrico || {});
      setCarga(json.data?.carga || null);
    } catch {
      // Sin informe o sin red: la tabla funciona igual, solo sin alertas.
    }
  }, []);
  useEffect(() => { recargar(); }, [recargar]);
  return { alertas, biometrico, carga, recargar };
}

// ─── Modal con el detalle de lo que no cuadra ───────────────────────────────
export function ModalAlertaRegistro({ row, alertas, carga, onCerrar }) {
  if (!row) return null;
  return (
    <div onClick={onCerrar} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: "#fff", borderRadius: 14, width: "min(760px, 100%)", maxHeight: "85vh", overflow: "auto", boxShadow: "0 20px 60px rgba(0,0,0,.25)" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid #fde68a", background: "#fffbeb", display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <div style={{ fontSize: 11, fontWeight: 800, color: "#b45309", letterSpacing: ".08em", textTransform: "uppercase" }}>Alertas del informe Netlife</div>
            <div style={{ fontSize: 16, fontWeight: 900, color: "#111827", marginTop: 4 }}>
              {row.nombre_cliente_completo || "Cliente"} · {row.netlife_login || "sin login"}
            </div>
            <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
              ID {row.id}{carga ? ` · Informe del ${carga.fecha_corte} (cargado ${fechaHora(carga.cargado_en)})` : ""}
            </div>
          </div>
          <button type="button" onClick={onCerrar} style={{ border: "1px solid #e5e7eb", background: "#fff", borderRadius: 8, padding: "6px 10px", cursor: "pointer", fontWeight: 800 }}>✕</button>
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
          <thead>
            <tr style={{ background: "#f8fafc", color: "#475569", textAlign: "left" }}>
              {["Hoja", "Campo", "Netlife", "ERP", "Detalle"].map((h) => <th key={h} style={{ padding: "8px 10px", borderBottom: "1px solid #e5e7eb" }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {(alertas || []).map((a, i) => (
              <tr key={i} style={{ borderBottom: "1px solid #f1f5f9", verticalAlign: "top" }}>
                <td style={{ padding: "8px 10px", fontWeight: 800, color: "#92400e", whiteSpace: "nowrap" }}>{a.tipo}</td>
                <td style={{ padding: "8px 10px", fontWeight: 700 }}>{a.campo}</td>
                <td style={{ padding: "8px 10px" }}>{a.informe}</td>
                <td style={{ padding: "8px 10px" }}>{a.erp}</td>
                <td style={{ padding: "8px 10px", color: "#334155" }}>{a.mensaje}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Submódulo ──────────────────────────────────────────────────────────────
const card = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 14, padding: 16 };
const th = { padding: "8px 10px", textAlign: "left", fontSize: 11, color: "#64748b", textTransform: "uppercase", borderBottom: "1px solid #e5e7eb", background: "#f8fafc" };
const td = { padding: "8px 10px", fontSize: 12.5, borderBottom: "1px solid #f1f5f9" };

function Kpi({ titulo, valor, sub, color = "#0f172a" }) {
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: "#94a3b8", textTransform: "uppercase", letterSpacing: ".06em" }}>{titulo}</div>
      <div style={{ fontSize: 22, fontWeight: 900, color, marginTop: 4 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function TablaGrupo({ titulo, filas, total }) {
  return (
    <div style={card}>
      <div style={{ fontWeight: 900, marginBottom: 8 }}>{titulo}</div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr><th style={th}>Nombre</th><th style={th}>Clientes</th><th style={th}>Saldo</th><th style={th}>% saldo</th></tr></thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.nombre}>
              <td style={td}>{f.nombre}</td>
              <td style={td}>{f.clientes}</td>
              <td style={td}>{money(f.saldo_fac)}</td>
              <td style={td}>{total ? pct((f.saldo_fac / total) * 100) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ModuloInformeNetlife({ onVolver }) {
  const [resumen, setResumen] = useState(null);
  const [cartera, setCartera] = useState(null);
  const [sinErp, setSinErp] = useState([]);
  const [totalAlertas, setTotalAlertas] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [subiendo, setSubiendo] = useState(false);
  const [mensaje, setMensaje] = useState(null);
  const [fechaCorte, setFechaCorte] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "America/Guayaquil" }));
  const inputRef = useRef(null);

  const cargar = useCallback(async () => {
    setCargando(true);
    try {
      const [r1, r2, r3] = await Promise.all([
        fetch(`${BASE}/resumen`, { headers: auth() }).then((r) => r.json()),
        fetch(`${BASE}/cartera`, { headers: auth() }).then((r) => r.json()),
        fetch(`${BASE}/alertas`, { headers: auth() }).then((r) => r.json()),
      ]);
      if (!r1.success) throw new Error(r1.error);
      setResumen(r1.data);
      setCartera(r2.success ? r2.data : null);
      setSinErp(r3.success ? r3.data?.logins_sin_erp || [] : []);
      setTotalAlertas(r3.success ? Object.keys(r3.data?.alertas || {}).length : 0);
    } catch (e) {
      setMensaje({ tipo: "error", texto: e.message || "No se pudo cargar el informe." });
    } finally {
      setCargando(false);
    }
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const subir = async (archivo) => {
    if (!archivo) return;
    if (resumen && !window.confirm(`Se reemplazará el informe del ${resumen.fecha_corte} por este archivo. ¿Continuar?`)) return;
    setSubiendo(true);
    setMensaje(null);
    try {
      const fd = new FormData();
      fd.append("archivo", archivo);
      fd.append("fecha_corte", fechaCorte);
      const res = await fetch(`${BASE}/cargar`, { method: "POST", headers: auth(), body: fd });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setMensaje({ tipo: "ok", texto: `Informe cargado: ${json.data.resumen.registros_con_alerta} registros con alerta.` });
      await cargar();
    } catch (e) {
      setMensaje({ tipo: "error", texto: e.message || "No se pudo subir el archivo." });
    } finally {
      setSubiendo(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const exportarCartera = () => {
    if (!cartera) return;
    const wb = XLSX.utils.book_new();
    const t = cartera.tramos.map((x) => ({ Tramo: `${x.nombre} o más`, "Clientes incorte": x.clientes, "Ventas activas ERP": x.ventas_activas, "Ratio %": x.ratio, "Saldo facturado": x.saldo_fac, "Saldo total": x.saldo_total }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(t), "Ratios");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cartera.por_facturas), "Por facturas");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cartera.por_forma_pago), "Por forma de pago");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cartera.por_provincia), "Por provincia");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cartera.por_vendedor), "Por vendedor");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sinErp), "Logins sin ERP");
    XLSX.writeFile(wb, `Cartera_Mora_${cartera.fecha_corte}.xlsx`);
  };

  const r = resumen?.resumen;
  const c = cartera?.resumen;

  return (
    <div style={{ padding: 18, background: "#f3f4f6", minHeight: "100vh", color: "#0f172a" }}>
      <div style={{ ...card, background: "linear-gradient(135deg,#f8fafc,#fefce8)" }}>
        <button onClick={onVolver} style={{ marginBottom: 10, background: "#fff", border: "1px solid #dbe4f0", borderRadius: 999, padding: "6px 14px", fontSize: 12, fontWeight: 800, color: "#4f46e5", cursor: "pointer" }}>← Volver a Backoffice</button>
        <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: ".18em", color: "#b45309", textTransform: "uppercase" }}>Backoffice · Informe Netlife</div>
        <h2 style={{ margin: "6px 0 4px", fontSize: 26, fontWeight: 900 }}>Informe diario Netlife</h2>
        <p style={{ margin: 0, color: "#64748b", fontSize: 12.5 }}>
          Sube el Excel INF_VENTAS_DIARIA_DISTRIBUIDORES del día. Cada carga reemplaza la anterior y actualiza las alertas de Registros y el reporte de mora.
        </p>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap", marginTop: 14 }}>
          <label style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}>
            Fecha de corte
            <input type="date" value={fechaCorte} onChange={(e) => setFechaCorte(e.target.value)} style={{ display: "block", marginTop: 4, padding: "8px 10px", borderRadius: 10, border: "1px solid #dbe4f0" }} />
          </label>
          <input ref={inputRef} type="file" accept=".xlsx,.xls" style={{ display: "none" }} onChange={(e) => subir(e.target.files?.[0])} />
          <button type="button" disabled={subiendo} onClick={() => inputRef.current?.click()} style={{ padding: "9px 16px", borderRadius: 10, border: "1px solid #d97706", background: subiendo ? "#fcd34d" : "#f59e0b", color: "#fff", fontWeight: 900, cursor: subiendo ? "wait" : "pointer" }}>
            {subiendo ? "Procesando..." : "⬆ Cargar Excel del día"}
          </button>
          <button type="button" onClick={cargar} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #c7d2fe", background: "#eef2ff", color: "#3730a3", fontWeight: 700, cursor: "pointer" }}>Refrescar</button>
          {cartera && <button type="button" onClick={exportarCartera} style={{ padding: "9px 14px", borderRadius: 10, border: "1px solid #bbf7d0", background: "#ecfdf5", color: "#047857", fontWeight: 800, cursor: "pointer" }}>⬇ Descargar reporte</button>}
        </div>
        {mensaje && (
          <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, fontSize: 12.5, fontWeight: 700, background: mensaje.tipo === "ok" ? "#ecfdf5" : "#fef2f2", color: mensaje.tipo === "ok" ? "#047857" : "#b91c1c" }}>{mensaje.texto}</div>
        )}
        {resumen && (
          <div style={{ marginTop: 10, fontSize: 12, color: "#64748b" }}>
            Última carga: <b>{resumen.archivo}</b> · corte {resumen.fecha_corte} · {fechaHora(resumen.cargado_en)} · por {resumen.usuario || "—"}
          </div>
        )}
      </div>

      {cargando && <div style={{ padding: 20, color: "#64748b" }}>Cargando…</div>}
      {!cargando && !resumen && <div style={{ ...card, marginTop: 14, color: "#64748b" }}>Aún no hay un informe cargado.</div>}

      {!cargando && r && (
        <>
          <h3 style={{ margin: "18px 0 8px" }}>Cruce con el ERP</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
            <Kpi titulo="Filas venta bruta" valor={r.filas_bruta} sub={`${r.logins_duplicados} logins duplicados depurados`} />
            <Kpi titulo="Registros ERP cruzados" valor={r.registros_erp_cruzados} />
            <Kpi titulo="Registros con alerta" valor={totalAlertas} color="#b45309" sub="Ver en Registros → filtro Alertas: Sí" />
            <Kpi titulo="Logins sin ERP" valor={sinErp.length} color="#b91c1c" sub="Están en Netlife y no en envios_ventas" />
          </div>
        </>
      )}

      {!cargando && c && (
        <>
          <h3 style={{ margin: "18px 0 8px" }}>Cartera en mora (incorte) · cierre {cartera.fecha_corte}</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
            <Kpi titulo="Clientes en incorte" valor={c.clientes_incorte} sub={`Ratio general ${pct(c.ratio_general)} de ${c.ventas_activas_erp} activas`} color="#b91c1c" />
            <Kpi titulo="Saldo facturado" valor={money(c.saldo_facturado)} sub={`Ticket promedio ${money(c.ticket_promedio)}`} />
            <Kpi titulo="Saldo total" valor={money(c.saldo_total)} sub={`Diferido ${money(c.saldo_diferido)}`} />
            <Kpi titulo="Por emitir" valor={money(c.saldo_por_emitir)} sub={`Anticipos ${money(c.anticipos)}`} />
            <Kpi titulo="Incortes del día" valor={c.incortes_del_dia} />
          </div>

          <div style={{ ...card, marginTop: 12 }}>
            <div style={{ fontWeight: 900, marginBottom: 4 }}>Ratios de mora por días de deuda</div>
            <div style={{ fontSize: 11.5, color: "#64748b", marginBottom: 8 }}>
              Días de deuda = facturas impagas × 30. Ratio = clientes en incorte del tramo ÷ ventas NOVONET activas del ERP con esa antigüedad o más.
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{["Tramo", "Clientes incorte", "Ventas activas", "Ratio", "Saldo facturado", "Saldo total"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {cartera.tramos.map((t) => (
                  <tr key={t.id}>
                    <td style={{ ...td, fontWeight: 800 }}>{t.nombre} o más</td>
                    <td style={td}>{t.clientes}</td>
                    <td style={td}>{t.ventas_activas}</td>
                    <td style={{ ...td, fontWeight: 900, color: t.ratio > 5 ? "#b91c1c" : "#0f172a" }}>{pct(t.ratio)}</td>
                    <td style={td}>{money(t.saldo_fac)}</td>
                    <td style={td}>{money(t.saldo_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12, marginTop: 12 }}>
            <TablaGrupo titulo="Por número de facturas impagas" total={c.saldo_facturado}
              filas={cartera.por_facturas.map((f) => ({ nombre: `${f.facturas} factura(s) · ~${f.dias} días`, clientes: f.clientes, saldo_fac: f.saldo_fac }))} />
            <TablaGrupo titulo="Por forma de pago" filas={cartera.por_forma_pago} total={c.saldo_facturado} />
            <TablaGrupo titulo="Por provincia" filas={cartera.por_provincia} total={c.saldo_facturado} />
            <TablaGrupo titulo="Top 10 vendedores con mora" filas={cartera.por_vendedor.slice(0, 10)} total={c.saldo_facturado} />
          </div>
        </>
      )}

      {!cargando && sinErp.length > 0 && (
        <div style={{ ...card, marginTop: 12 }}>
          <div style={{ fontWeight: 900, marginBottom: 8 }}>Logins de Netlife que no están en el ERP ({sinErp.length})</div>
          <div style={{ maxHeight: 320, overflow: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr>{["Login", "Estado Netlife", "Plan", "Fecha"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {sinErp.map((s) => (
                  <tr key={s.login}><td style={td}>{s.login}</td><td style={td}>{s.estado}</td><td style={td}>{s.plan}</td><td style={td}>{s.fecha}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
