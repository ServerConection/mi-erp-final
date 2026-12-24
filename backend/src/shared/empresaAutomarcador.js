'use strict'
/**
 * Automarcador: usuarios puntuales que trabajan con NOVONET y VELSA.
 * El resto queda SIEMPRE con la empresa registrada en su usuario, aunque mande
 * otra en la URL. OJO: la misma lista está en
 * frontend/src/utils/empresaAutomarcador.js (allá solo decide si se ve el selector).
 */
const USUARIOS_MULTIEMPRESA = new Set(['ARODRIGUEZ'])
const EMPRESAS = new Set(['NOVONET', 'VELSA'])

/**
 * Middleware, DESPUÉS de verificarToken y soloAutomarcador. Cambia la empresa
 * solo en esta petición (copia de req.user; no toca la BD ni la sesión), así
 * base, asesores, campañas y reportes salen todos de la misma empresa.
 */
function empresaAutomarcador(req, res, next) {
  const usuario = String(req.user?.usuario || '').trim().toUpperCase()
  const pedida = req.query?.empresa
  if (!USUARIOS_MULTIEMPRESA.has(usuario) || pedida === undefined) return next()
  const empresa = String(pedida).trim().toUpperCase()
  if (!EMPRESAS.has(empresa)) return res.status(400).json({ success: false, error: 'Empresa no válida' })
  req.user = { ...req.user, empresa }
  return next()
}

module.exports = { empresaAutomarcador }
