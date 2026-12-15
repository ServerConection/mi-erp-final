const express = require('express');
const router  = express.Router();
const {
  triggerSync,
  getSyncStatus,
  getResumenVelsaBitrix,
  getTablaBitrix,
  getLiveActividad,
} = require('../controllers/bitrix.controller');

const { verificarToken } = require('../middleware/auth');
const pool = require('../config/db');
const { esEtapaVentaSubida } = require('../shared/bitrixEtapas');

// Sync manual — sí requiere auth (acción que modifica datos)
router.post('/sync',        verificarToken, triggerSync);
router.get('/sync/status',  verificarToken, getSyncStatus);

// Consultas de solo lectura — sin verificarToken igual que indicadoresVelsa.routes.js
router.get('/velsa',        getResumenVelsaBitrix);
router.get('/velsa/tabla',  getTablaBitrix);
router.get('/live-actividad', getLiveActividad);

router.get('/origenes', verificarToken, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT DISTINCT UPPER(TRIM(source)) AS source
      FROM bitrix_webhook_leads
      WHERE source IS NOT NULL
        AND TRIM(source) <> ''
      ORDER BY UPPER(TRIM(source)) ASC
    `);

    const origenes = result.rows.map(r => r.source).filter(Boolean);
    return res.json({ success: true, data: origenes });
  } catch (error) {
    console.error('[bitrix.origenes] ERROR:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Valida el ID en la tabla global, sin filtrar por la empresa del usuario.
router.get('/validar-venta/:idBitrix', verificarToken, async (req, res) => {
  try {
    const { idBitrix } = req.params;
    const result = await pool.query(
      `SELECT bitrix_id, empresa, etapa, etapa_bitrix, source,
              created_at_ecuador, created_at
       FROM bitrix_webhook_leads
       WHERE bitrix_id::text = $1
       ORDER BY created_at DESC NULLS LAST`,
      [idBitrix]
    );

    if (result.rows.length === 0) {
      return res.json({
       success: false,
       existe: false,
       error: `El ID Bitrix #${idBitrix} no existe en bitrix_webhook_leads.`
      });
    }

    // El mismo número puede existir en más de una cuenta Bitrix. Como la
    // validación ya no es por empresa, basta con que una coincidencia esté en
    // VENTA SUBIDA.
    const lead = result.rows.find(esEtapaVentaSubida) || result.rows[0];
    const etapa = lead.etapa_bitrix || lead.etapa;
    // `etapa` se persiste como slug (venta_subida) y `etapa_bitrix` como
    // nombre visible (VENTA SUBIDA). La validacion anterior comparaba el slug
    // literalmente con el nombre visible y rechazaba negocios validos.
    const esVentaSubida = esEtapaVentaSubida(lead);

    if (!esVentaSubida) {
      return res.json({
       success: false,
       existe: true,
       etapaValida: false,
       error: `El ID Bitrix #${idBitrix} existe, pero no está en etapa VENTA SUBIDA.`
      });
    }

    res.json({
      success: true,
      existe: true,
      data: {
       idBitrix: lead.bitrix_id,
       empresa: lead.empresa,
       etapa,
       source: lead.source,
       creadoEl: lead.created_at_ecuador || lead.created_at,
       etapaValida: true,
       existeEnTabla: true
      }
    });
  } catch (error) {
    console.error('[bitrix.validar-venta] ERROR:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
