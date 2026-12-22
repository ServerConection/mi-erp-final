/**
 * /api/llamadas/whatsapp — campañas de llamadas por WhatsApp Desktop.
 * Asesor: solo su propia cola. Supervisión: mismos perfiles del Automarcador.
 */
const express = require('express')
const { crearServicio } = require('../services/llamadasWhatsapp.service')
const { crearMovedorEtapas } = require('../services/automarcadorEtapas.service')
const { empresaAutomarcador } = require('../shared/empresaAutomarcador')

function crearRouter({
  db = require('../config/db'),
  auth = require('../middleware/auth'),
  lists = require('../services/waBitrixContactLists.service'),
  movedor = crearMovedorEtapas(),
} = {}) {
  const router = express.Router()
  const svc = crearServicio(db)

  const responder = (fn) => async (req, res) => {
    try { res.json({ success: true, data: await fn(req) }) }
    catch (err) {
      if (!err.status) console.error('[LLAMADAS-WA]', err.message)
      res.status(err.status || 500).json({ success: false, error: err.status ? err.message : 'Error interno del servidor' })
    }
  }

  router.use(auth.verificarToken, express.json({ limit: '64kb' }))

  // ── Asesor ────────────────────────────────────────────────────────────────
  router.get('/cola', responder(async (req) => ({
    ...(await svc.resumenAsesor(req.user.id)),
    actual: await svc.pendiente(req.user.id),
    etapas: svc.OPCIONES_ETAPA,
  })))
  router.post('/siguiente', responder(req => svc.siguiente(req.user.id)))
  router.post('/resultado', responder(req => {
    const { item_id, estado, duracion } = req.body || {}
    return svc.registrarResultado(req.user.id, { item_id, estado, duracion })
  }))
  router.get('/razones', responder(() => movedor.razonesDescarte()))
  // Igual que el Automarcador: si Bitrix falla, la tipificación queda guardada.
  router.post('/tipificar', responder(async (req) => {
    const r = await svc.tipificar(req.user.id, req.body || {})
    if (!r.etapa || !r.deal_id || !['NOVONET', 'VELSA'].includes(r.empresa)) return { ...r, etapa_ok: null, etapa_msg: 'Tipificado' }
    try {
      const m = await movedor.mover({ dealId: r.deal_id, etapa: r.etapa, razon: r.razon })
      await svc.marcarEtapa(r.item_id, 'ok').catch(() => {})
      return { ...r, etapa_ok: true, etapa_msg: m.sinCambio ? `Ya estaba en ${m.etapa}` : `Movido a ${m.etapa}` }
    } catch (err) {
      console.error('[LLAMADAS-WA] mover etapa:', err.message)
      await svc.marcarEtapa(r.item_id, `error: ${err.message}`).catch(() => {})
      return { ...r, etapa_ok: false, etapa_msg: `Guardado, pero no se movió en Bitrix: ${err.message}` }
    }
  }))

  // ── Supervisión ───────────────────────────────────────────────────────────
  router.use('/admin', auth.soloAutomarcador, empresaAutomarcador)
  router.get('/admin/asesores', responder(req => svc.listarAsesores(req.user)))
  router.get('/admin/campanas', responder(req => svc.listarCampanas(req.user, req.query)))
  router.post('/admin/campanas', responder(async (req) => {
    const b = req.body || {}
    const consulta = await lists.consultar(req.user, { ...b, solo_pipeline_oficial: true }, db)
    return svc.crearCampana(req.user, {
      nombre: String(b.name || '').trim() || `WhatsApp ${new Date().toISOString().slice(0, 10)}`,
      filtros: { stage_ids: b.stage_ids, responsible_ids: b.responsible_ids, source_ids: b.source_ids, date_from: b.date_from, date_to: b.date_to },
      asesorIds: b.asesor_ids,
      items: consulta.items,
    })
  }))
  router.post('/admin/campanas/:id/estado', responder(req => svc.cambiarEstado(req.user, req.params.id, req.body?.estado)))
  router.post('/admin/campanas/:id/reintentar', responder(req => svc.reintentar(req.user, req.params.id)))
  router.get('/admin/control', responder(req => svc.control(req.user)))
  router.get('/admin/historial', responder(req => svc.historial(req.user, req.query)))

  return router
}

module.exports = { crearRouter }
