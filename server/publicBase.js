/**
 * Resolve the public origin this lab is hosted on.
 * Prefer the browser Origin (X-Lab-Public-Origin), then proxy headers, then Host.
 */

import { AsyncLocalStorage } from 'node:async_hooks'

/** @type {AsyncLocalStorage<{ publicBaseUrl: string }>} */
export const publicBaseContext = new AsyncLocalStorage()

/**
 * @param {string | undefined | null} value
 */
export function normalizeOrigin(value) {
  if (!value || typeof value !== 'string') return ''
  try {
    const u = new URL(value.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.origin.replace(/\/$/, '')
  } catch {
    return ''
  }
}

/**
 * @param {import('express').Request} req
 */
export function detectPublicBaseFromRequest(req) {
  const fromLab = normalizeOrigin(req.get('x-lab-public-origin'))
  if (fromLab) return fromLab

  const fromOrigin = normalizeOrigin(req.get('origin'))
  if (fromOrigin) return fromOrigin

  const forwardedHost = String(req.get('x-forwarded-host') || '')
    .split(',')[0]
    .trim()
  const host = forwardedHost || String(req.get('host') || '').trim()
  if (!host) return ''

  const forwardedProto = String(req.get('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
  const proto =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : req.secure
        ? 'https'
        : 'http'

  return normalizeOrigin(`${proto}://${host}`)
}

/**
 * @param {string} fallback
 */
export function getRequestPublicBaseUrl(fallback) {
  const fromCtx = publicBaseContext.getStore()?.publicBaseUrl
  if (fromCtx) return fromCtx.replace(/\/$/, '')
  return String(fallback || '').replace(/\/$/, '')
}

/**
 * Prefer HTTPS public hosts over localhost when adopting a detected origin.
 * @param {string} current
 * @param {string} detected
 */
export function shouldAdoptPublicBase(current, detected) {
  const next = normalizeOrigin(detected)
  if (!next) return false
  const cur = normalizeOrigin(current) || current
  if (next === cur) return false

  const nextLocal = /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(next)
  const curLocal = !cur || /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cur)

  // Always follow the browser/tunnel origin for this request's URL building.
  // Persist when moving to a public host, or when both are local (port change).
  if (!nextLocal) return true
  if (curLocal) return true
  // Do not overwrite a saved public tunnel with localhost when someone opens UI locally.
  return false
}
