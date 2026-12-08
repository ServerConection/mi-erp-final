// src/routes/backofficeInformeNetlife.routes.js
// ============================================================
// Backoffice · Informe diario Netlife
//   POST /api/backoffice-informe-netlife/cargar   → sube el Excel del día
//        (conserva el histórico; reemplaza solo si ya existe esa fecha)
//   GET  /api/backoffice-informe-netlife/resumen  → datos de la última carga
//   GET  /api/backoffice-informe-netlife/alertas  → alertas por id de envios_ventas
//   GET  /api/backoffice-informe-netlife/cartera  → reporte de cartera en mora
//   GET  /api/backoffice-informe-netlife/cartera-historica → cortes diarios
// Acceso: ADMINISTRADOR y ATC (igual que Backoffice).
//
// Las alertas se calculan en vivo contra envios_ventas: si backoffice corrige
// el estado o la fecha, la alerta desaparece sin volver a subir el Excel.
// ============================================================

const express = require('express');
const multer = require('multer');
const router = express.Router();
const pool = require('../config/db');
const { verificarToken } = require('../middleware/auth');
const svc = require('../services/informeNetlife.service');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } });

const PERFILES = new Set(['ADMINISTRADOR', 'ATC']);
const soloBackoffice = (req, res, next) => {
  const perfil = (req.user?.perfil || '').trim().toUpperCase();
  if (!PERFILES.has(perfil)) {
    return res.status(403).json({ success: false, error: 'Tu perfil no tiene acceso al módulo de Backoffice.' });
  }
  next();
};
router.use(verificarToken, soloBackoffice);

// ─── esquema (se crea solo la primera vez) ──────────────────────────────────
let esquemaListo = null;
function asegurarEsquema() {
  if (!esquemaListo) {
    esquemaListo = pool.query(`
      CREATE TABLE IF NOT EXISTS bo_informe_netlife_carga (
        id           SERIAL PRIMARY KEY,
        archivo      TEXT,
        fecha_corte  DATE NOT NULL,
        usuario      TEXT,
        cargado_en   TIMESTAMPTZ NOT NULL DEFAULT now(),
        resumen      JSONB
      );
      CREATE TABLE IF NOT EXISTS bo_informe_netlife_datos (
        carga_id  INTEGER PRIMARY KEY REFERENCES bo_informe_netlife_carga(id) ON DELETE CASCADE,
        bruta     JSONB NOT NULL,
        adc       JSONB NOT NULL,
        incorte   JSONB NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_bo_informe_netlife_fecha_corte
        ON bo_informe_netlife_carga (fecha_corte);
    `).catch((e) => { esquemaListo = null; throw e; });
  }
  return esquemaListo;
}

// Último corte cronológico con sus datos (alimenta resumen y alertas actuales).
async function ultimaCarga() {
  await asegurarEsquema();
  const { rows } = await pool.query(`
    SELECT c.id, c.archivo, c.fecha_corte::text AS fecha_corte, c.usuario, c.cargado_en, c.resumen,
           d.bruta, d.adc, d.incorte
      FROM bo_informe_netlife_carga c
      JOIN bo_informe_netlife_datos d ON d.carga_id = c.id
     ORDER BY c.fecha_corte DESC, c.cargado_en DESC, c.id DESC LIMIT 1`);
  return rows[0] || null;
}

// Ventas del ERP cuyo login aparece en el informe.
async function registrosErpPorLogins(logins) {
  if (!logins.length) return [];
  const { rows } = await pool.query(`
    SELECT id, distribuidor_autorizado AS empresa, netlife_login, netlife_estatus_real, plan_contratado,
           plan_contratado_final, velocidad_plan, forma_pago, beneficios_de_ley, aplica_descuento_3ra_edad,
           public.parse_fecha_flex(fecha_activacion_netlife::text)::text AS fecha_activacion
      FROM envios_ventas
     WHERE LOWER(TRIM(netlife_login)) = ANY($1::text[])`, [logins]);
  return rows;
}

function loginsDelInforme(d) {
  return [...new Set([...d.bruta, ...d.adc, ...d.incorte].map((r) => r.login).filter(Boolean))];
}

const hoyEC = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Guayaquil' });

// ─── POST /cargar ───────────────────────────────────────────────────────────
router.post('/cargar', upload.single('archivo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: 'Adjunta el Excel del informe diario.' });
  let informe;
  try {
    informe = svc.leerInforme(req.file.buffer);
  } catch (e) {
    return res.status(400).json({ success: false, error: e.message });
  }
  if (!informe.bruta.length) {
    return res.status(400).json({ success: false, error: 'La hoja "Base Venta Bruta" no trae registros.' });
  }

  const fechaCorte = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fecha_corte || ''))
    ? req.body.fecha_corte : hoyEC();

  const client = await pool.connect();
  try {
    await asegurarEsquema();
    const registros = await registrosErpPorLogins(loginsDelInforme(informe));
    const { alertasPorId, logsSinErp } = svc.calcularAlertas(informe, registros);
    const { duplicados } = svc.depurarBruta(informe.bruta);
    const resumen = {
      filas_bruta: informe.bruta.length,
      filas_adc: informe.adc.length,
      filas_incorte: informe.incorte.length,
      logins_duplicados: duplicados,
      registros_erp_cruzados: registros.length,
      registros_con_alerta: Object.keys(alertasPorId).length,
      logins_sin_erp: logsSinErp.length,
    };

    await client.query('BEGIN');
    // Una recarga corrige solamente ese corte. Los demás días permanecen
    // guardados para construir el histórico de evolución de mora.
    await client.query('DELETE FROM bo_informe_netlife_carga WHERE fecha_corte=$1', [fechaCorte]);
    const { rows: [carga] } = await client.query(
      `INSERT INTO bo_informe_netlife_carga (archivo, fecha_corte, usuario, resumen)
       VALUES ($1, $2, $3, $4) RETURNING id, cargado_en`,
      [req.file.originalname, fechaCorte, req.user?.usuario || req.user?.nombre || null, resumen]
    );
    await client.query(
      `INSERT INTO bo_informe_netlife_datos (carga_id, bruta, adc, incorte) VALUES ($1, $2, $3, $4)`,
      [carga.id, JSON.stringify(informe.bruta), JSON.stringify(informe.adc), JSON.stringify(informe.incorte)]
    );
    await client.query('COMMIT');
    res.json({ success: true, data: { id: carga.id, fecha_corte: fechaCorte, cargado_en: carga.cargado_en, resumen } });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[INFORME-NETLIFE] cargar', e);
    res.status(500).json({ success: false, error: 'No se pudo guardar el informe.' });
  } finally {
    client.release();
  }
});

// ─── GET /resumen ───────────────────────────────────────────────────────────
router.get('/resumen', async (_req, res) => {
  try {
    const c = await ultimaCarga();
    if (!c) return res.json({ success: true, data: null });
    res.json({ success: true, data: { id: c.id, archivo: c.archivo, fecha_corte: c.fecha_corte, usuario: c.usuario, cargado_en: c.cargado_en, resumen: c.resumen } });
  } catch (e) {
    console.error('[INFORME-NETLIFE] resumen', e);
    res.status(500).json({ success: false, error: 'No se pudo leer la última carga.' });
  }
});

// ─── GET /alertas ───────────────────────────────────────────────────────────
router.get('/alertas', async (_req, res) => {
  try {
    const c = await ultimaCarga();
    if (!c) return res.json({ success: true, data: { carga: null, alertas: {}, logins_sin_erp: [] } });
    const registros = await registrosErpPorLogins(loginsDelInforme(c));
    const { alertasPorId, biometricoPorId, logsSinErp } = svc.calcularAlertas(c, registros);
    res.json({
      success: true,
      data: {
        carga: { id: c.id, fecha_corte: c.fecha_corte, cargado_en: c.cargado_en, archivo: c.archivo },
        alertas: alertasPorId,
        biometrico: biometricoPorId,
        logins_sin_erp: logsSinErp,
      },
    });
  } catch (e) {
    console.error('[INFORME-NETLIFE] alertas', e);
    res.status(500).json({ success: false, error: 'No se pudieron calcular las alertas.' });
  }
});

// ─── GET /cartera ───────────────────────────────────────────────────────────
// Denominador: ventas NOVONET ACTIVO/INCORTE del ERP (el informe es del
// distribuidor NOVONET), con su fecha de activación.
router.get('/cartera', async (_req, res) => {
  try {
    const c = await ultimaCarga();
    if (!c) return res.json({ success: true, data: null });
    const { rows } = await pool.query(`
      SELECT public.parse_fecha_flex(fecha_activacion_netlife::text)::text AS f
        FROM envios_ventas
       WHERE UPPER(TRIM(COALESCE(distribuidor_autorizado, ''))) = 'NOVONET'
         AND UPPER(TRIM(COALESCE(netlife_estatus_real, ''))) IN ('ACTIVO', 'INCORTE')`);
    const activas = rows.map((r) => r.f).filter(Boolean);
    res.json({ success: true, data: svc.reporteCartera(c.incorte, activas, c.fecha_corte) });
  } catch (e) {
    console.error('[INFORME-NETLIFE] cartera', e);
    res.status(500).json({ success: false, error: 'No se pudo armar el reporte de cartera.' });
  }
});

// ─── GET /cartera-historica ───
// Serie independiente del resumen actual. Devuelve una fotografía por fecha
// de corte para graficar entradas, pagos y migración entre rangos de mora.
router.get('/cartera-historica', async (_req, res) => {
  try {
    await asegurarEsquema();
    const [{ rows: cargas }, { rows: activasRows }] = await Promise.all([
      pool.query(`
        SELECT c.id, c.fecha_corte::text AS fecha_corte, c.archivo, c.usuario, c.cargado_en,
               d.incorte
          FROM bo_informe_netlife_carga c
          JOIN bo_informe_netlife_datos d ON d.carga_id = c.id
         ORDER BY c.fecha_corte ASC, c.id ASC`),
      pool.query(`
        SELECT public.parse_fecha_flex(fecha_activacion_netlife::text)::text AS f
          FROM envios_ventas
         WHERE UPPER(TRIM(COALESCE(distribuidor_autorizado, ''))) = 'NOVONET'
           AND UPPER(TRIM(COALESCE(netlife_estatus_real, ''))) IN ('ACTIVO', 'INCORTE')`),
    ]);
    const activas = activasRows.map((r) => r.f).filter(Boolean);
    const data = cargas.map((c) => {
      const reporte = svc.reporteCartera(Array.isArray(c.incorte) ? c.incorte : [], activas, c.fecha_corte);
      return {
        id: c.id,
        fecha_corte: c.fecha_corte,
        archivo: c.archivo,
        usuario: c.usuario,
        cargado_en: c.cargado_en,
        resumen: reporte.resumen,
        rangos: reporte.rangos,
      };
    });
    res.json({ success: true, data });
  } catch (e) {
    console.error('[INFORME-NETLIFE] cartera-historica', e);
    res.status(500).json({ success: false, error: 'No se pudo armar el histórico de cartera.' });
  }
});

module.exports = router;
