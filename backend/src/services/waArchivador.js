/**
 * Archivador de medios de WhatsApp hacia el servidor de almacenamiento local.
 *
 * Problema: las fotos, audios y documentos de los chats (in-*.jpg, out-*.ogg…)
 * se guardan en el disco de Render (WA_UPLOADS_DIR) y lo llenan (ENOSPC).
 *
 * Solución:
 *  1. archivar(): cada WA_ARCHIVAR_CADA_MIN minutos sube al servidor local
 *     (local-storage-server, vía túnel) los archivos de chat con más de
 *     WA_ARCHIVAR_DIAS días. Solo borra la copia de Render cuando el servidor
 *     local confirma que guardó el MISMO número de bytes.
 *  2. servir(): si el Inbox pide /wa-uploads/<archivo> y ya no está en Render,
 *     lo trae del servidor local y lo entrega.
 *  3. traer(): usado por waMediaFallback para reenviar un archivo archivado.
 *
 * Solo toca archivos de chat (in-/out-). Imágenes de campañas, chatbots y
 * presentaciones NO se archivan.
 *
 * Variables (Render, servicio erp-wabot):
 *   STORAGE_SERVER_URL, STORAGE_API_KEY  — las mismas del ERP
 *   WA_ARCHIVAR_DIAS      — antigüedad mínima en días. 0 o vacío = apagado
 *   WA_ARCHIVAR_LOTE      — archivos por ronda (default 40)
 *   WA_ARCHIVAR_CADA_MIN  — minutos entre rondas (default 30)
 */
'use strict'

const fs = require('fs')
const fsp = fs.promises
const path = require('path')

const WA_DIR = process.env.WA_UPLOADS_DIR || path.join(__dirname, '../../wa_uploads')
const URL_BASE = (process.env.STORAGE_SERVER_URL || '').replace(/\/+$/, '')
const API_KEY = process.env.STORAGE_API_KEY || ''
const DIAS = Number(process.env.WA_ARCHIVAR_DIAS || 0)
const LOTE = Math.max(1, Number(process.env.WA_ARCHIVAR_LOTE || 40))
const CADA_MIN = Math.max(5, Number(process.env.WA_ARCHIVAR_CADA_MIN || 30))
const TIMEOUT_MS = 60_000

// Mismo formato que genera BaileysManager: in-<ms>-<rand>.<ext> / out-…
const NOMBRE_CHAT = /^(in|out)-\d+-\d+\.[a-z0-9]{1,8}$/i

const conectado = () => Boolean(URL_BASE && API_KEY)
const esArchivable = (nombre) => NOMBRE_CHAT.test(nombre || '')

let timer = null
let corriendo = false

async function pedir(ruta, opciones = {}) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS)
  try {
    return await fetch(URL_BASE + ruta, {
      ...opciones,
      headers: { 'x-api-key': API_KEY, ...(opciones.headers || {}) },
      signal: ac.signal,
      redirect: 'error',
    })
  } finally {
    clearTimeout(t)
  }
}

/** Sube un archivo y devuelve true solo si el servidor guardó los mismos bytes. */
async function subir(nombre) {
  const ruta = path.join(WA_DIR, nombre)
  const buf = await fsp.readFile(ruta)
  const resp = await pedir(`/wa/${encodeURIComponent(nombre)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream' },
    body: buf,
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok || !data.success) {
    throw new Error(`HTTP ${resp.status}${data.error ? ': ' + data.error : ''}`)
  }
  return Number(data.bytes) === buf.length
}

/** Una ronda: sube y libera los archivos de chat más antiguos. */
async function archivar() {
  if (corriendo || !conectado() || !(DIAS > 0)) return
  corriendo = true
  const limite = Date.now() - DIAS * 86_400_000
  let movidos = 0
  let liberados = 0
  try {
    const entradas = await fsp.readdir(WA_DIR, { withFileTypes: true }).catch(() => [])
    const candidatos = []
    for (const e of entradas) {
      if (!e.isFile() || !esArchivable(e.name)) continue
      const st = await fsp.stat(path.join(WA_DIR, e.name)).catch(() => null)
      if (st && st.mtimeMs < limite) candidatos.push({ nombre: e.name, mtime: st.mtimeMs, size: st.size })
    }
    candidatos.sort((a, b) => a.mtime - b.mtime)

    for (const c of candidatos.slice(0, LOTE)) {
      try {
        if (!(await subir(c.nombre))) {
          console.warn(`[waArchivo] tamaño distinto en el servidor local, se conserva: ${c.nombre}`)
          continue
        }
        await fsp.unlink(path.join(WA_DIR, c.nombre))
        movidos++
        liberados += c.size
      } catch (e) {
        // Túnel o PC apagados: se corta la ronda y se reintenta en la próxima.
        console.warn(`[waArchivo] no se pudo archivar ${c.nombre}: ${e.message}. Se reintenta luego.`)
        break
      }
    }
    if (movidos || candidatos.length) {
      console.log(`[waArchivo] ${movidos}/${candidatos.length} archivados, ${(liberados / 1048576).toFixed(1)} MB liberados`)
    }
  } catch (e) {
    console.error('[waArchivo] error en la ronda:', e.message)
  } finally {
    corriendo = false
  }
}

/** Trae un archivo archivado. Devuelve {buffer, contentType} o null. */
async function traer(nombre) {
  if (!conectado() || !esArchivable(nombre)) return null
  try {
    const resp = await pedir(`/wa/${encodeURIComponent(nombre)}`)
    if (!resp.ok) return null
    return {
      buffer: Buffer.from(await resp.arrayBuffer()),
      contentType: resp.headers.get('content-type') || 'application/octet-stream',
    }
  } catch (e) {
    console.warn(`[waArchivo] no se pudo traer ${nombre}: ${e.message}`)
    return null
  }
}

/** Middleware para /wa-uploads: va DESPUÉS de express.static. */
async function servir(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next()
  let nombre
  try { nombre = decodeURIComponent(req.path.replace(/^\/+/, '')) } catch { return next() }
  if (!esArchivable(nombre)) return next()
  const archivo = await traer(nombre)
  if (!archivo) return next()
  res.set('Content-Type', archivo.contentType)
  res.set('Cache-Control', 'private, max-age=604800')
  res.send(archivo.buffer)
}

function iniciar() {
  if (timer) return
  if (!(DIAS > 0)) {
    console.log('[waArchivo] apagado (WA_ARCHIVAR_DIAS no definido).')
    return
  }
  if (!conectado()) {
    console.warn('[waArchivo] WA_ARCHIVAR_DIAS definido pero faltan STORAGE_SERVER_URL / STORAGE_API_KEY.')
    return
  }
  console.log(`[waArchivo] activo: archivos de chat con más de ${DIAS} días, ${LOTE} por ronda cada ${CADA_MIN} min.`)
  setTimeout(archivar, 60_000).unref()
  timer = setInterval(archivar, CADA_MIN * 60_000)
  timer.unref()
}

function detener() {
  if (timer) clearInterval(timer)
  timer = null
}

module.exports = { iniciar, detener, archivar, servir, traer, esArchivable }
