/**
 * AUTOMARCADOR — mover la negociación de etapa al tipificar.
 *
 * El asesor elige la ETAPA en la app Automarcador; el ERP mueve el deal en
 * Bitrix (crm.deal.update) a la etapa con ese nombre dentro de su embudo.
 * En DESCARTE también llena el campo "Razón Descarte".
 *
 * Etapas y campo se buscan en vivo por nombre (como el bot ATC), así no hay
 * IDs fijos en el código: si cambian en Bitrix, el ERP los toma solo.
 */
const CACHE_MS = 10 * 60 * 1000
const MAPEO_VELSA_51 = {
  'pendiente cierre': 'GESTION DIARIA/ PENDIENTE CIERRE',
  'desiste de compra': 'DESCARTE',
  'no interesa costo plan': 'DESCARTE',
  'mantiene proveedor': 'DESCARTE',
  'otro proveedor': 'DESCARTE',
}

const normalizar = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim()

function crearMovedorEtapas({ bitrix = (...a) => require('./bitrix.service').bitrixCallNovonet(...a), now = () => Date.now() } = {}) {
  const etapasPorCat = new Map()
  let campoRazon = null

  async function etapas(categoria) {
    const k = String(categoria || '0')
    const c = etapasPorCat.get(k)
    if (c && now() - c.en < CACHE_MS) return c.lista
    const r = await bitrix('crm.dealcategory.stage.list', { id: k })
    const lista = (r?.result || []).map(e => ({ id: e.STATUS_ID, nombre: e.NAME }))
    etapasPorCat.set(k, { lista, en: now() })
    return lista
  }

  // Campo "Razón Descarte" del deal: código UF_CRM_… y sus opciones (si es lista).
  async function campoRazonDescarte() {
    if (campoRazon && now() - campoRazon.en < CACHE_MS) return campoRazon
    const r = await bitrix('crm.deal.fields', {})
    let hallado = null
    for (const [codigo, f] of Object.entries(r?.result || {})) {
      const etiquetas = [f.formLabel, f.listLabel, f.editFormLabel, f.title].map(normalizar)
      if (etiquetas.some(e => e === 'razon descarte' || e === 'razon de descarte')) {
        hallado = { codigo, tipo: f.type, opciones: (f.items || []).map(i => ({ id: String(i.ID), valor: i.VALUE })) }
        break
      }
    }
    campoRazon = { ...(hallado || { codigo: null, tipo: null, opciones: [] }), en: now() }
    return campoRazon
  }

  async function razonesDescarte() {
    const c = await campoRazonDescarte()
    return { lista: c.tipo === 'enumeration', opciones: c.opciones.map(o => o.valor), existe: !!c.codigo }
  }

  /** Mueve el deal a `etapa` (por nombre). En DESCARTE llena la razón. */
  async function mover({ dealId, etapa, razon }) {
    const id = String(dealId || '').trim()
    if (!/^\d+$/.test(id)) throw new Error('La llamada no tiene negociación de Bitrix')
    const deal = (await bitrix('crm.deal.get', { id }))?.result
    if (!deal) throw new Error(`No existe la negociación #${id} en Bitrix`)
    const etapaDestino = String(deal.CATEGORY_ID) === '51' ? (MAPEO_VELSA_51[normalizar(etapa)] || etapa) : etapa
    const destino = (await etapas(deal.CATEGORY_ID)).find(e => normalizar(e.nombre) === normalizar(etapaDestino))
    if (!destino) throw new Error(`La etapa "${etapa}" no existe en el embudo de esta negociación`)

    const fields = {}
    if (deal.STAGE_ID !== destino.id) fields.STAGE_ID = destino.id
    if (normalizar(etapaDestino) === 'descarte' && razon) {
      const c = await campoRazonDescarte()
      if (!c.codigo) throw new Error('No se encontró el campo "Razón Descarte" en Bitrix')
      if (c.tipo === 'enumeration') {
        const op = c.opciones.find(o => normalizar(o.valor) === normalizar(razon))
        if (!op) throw new Error(`La razón "${razon}" no existe en Bitrix`)
        fields[c.codigo] = op.id
      } else {
        fields[c.codigo] = String(razon).slice(0, 250)
      }
    }
    if (!Object.keys(fields).length) return { etapa: destino.nombre, sinCambio: true }
    await bitrix('crm.deal.update', { id, fields, params: { REGISTER_SONET_EVENT: 'Y' } })
    return { etapa: destino.nombre, anterior: deal.STAGE_ID }
  }

  return { mover, razonesDescarte, _normalizar: normalizar }
}

module.exports = { crearMovedorEtapas, normalizar }
