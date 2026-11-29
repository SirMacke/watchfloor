import { randomBytes } from 'node:crypto'
import type { H3Event } from 'h3'
import { allowedOrigins, authorize, configProblem, type AccessConfig, type Identity } from '../utils/access'

/**
 * Request gate and security headers (plan §8).
 *
 * Registered as the first layer of the server, ahead of Nitro's static file handler,
 * so every request is checked: pages, API routes and the built assets alike. A file in
 * `server/middleware` would run after the static handler and leave the bundles open.
 */
const production = process.env.NODE_ENV === 'production'
const proxyHeaders = ['cf-connecting-ip', 'cf-ray', 'x-forwarded-for', 'x-forwarded-host', 'forwarded', 'x-real-ip']
const messages = { 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not found', 503: 'Authentication unavailable' }
/** Content-hashed build output: safe to cache in the signed-in browser. Everything else is private. */
const BUILD_ASSETS = '/_nuxt/'

// Read per request so a changed environment never needs a rebuild. NODE_ENV is the exception:
// the build inlines it, so a production build cannot be switched into dev mode at runtime.
const settings = (): AccessConfig => ({
  AUTH_MODE: process.env.AUTH_MODE,
  NODE_ENV: process.env.NODE_ENV,
  CF_ACCESS_TEAM_DOMAIN: process.env.CF_ACCESS_TEAM_DOMAIN,
  CF_ACCESS_AUD: process.env.CF_ACCESS_AUD,
  WATCHFLOOR_ORIGINS: process.env.WATCHFLOOR_ORIGINS,
})

// Contexts of requests that passed the gate. Server-side rendering fetches API
// routes in-process on behalf of such a request; those calls carry the parent
// context and have no socket peer, so they are recognised here instead of by headers.
const admitted = new WeakMap<object, Identity | null>()

function securityHeaders(event: H3Event, path: string) {
  const nonce = randomBytes(16).toString('base64')
  event.context.cspNonce = nonce
  setResponseHeaders(event, {
    'Content-Security-Policy': [
      "default-src 'self'",
      "base-uri 'none'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      // Vite's dev client needs inline and eval; production scripts need the per-request nonce.
      production
        ? `script-src 'self' 'nonce-${nonce}'`
        : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      production ? "connect-src 'self'" : "connect-src 'self' ws: wss:",
    ].join('; '),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    ...(production ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  })
  if (!production || !path.startsWith(BUILD_ASSETS)) setResponseHeader(event, 'Cache-Control', 'no-store')
}

/** Address of the client socket. Forwarding headers are ignored, with one development-only exception. */
function peerAddress(event: H3Event) {
  const socket = event.node.req.socket
  if (socket?.remoteAddress) return socket.remoteAddress
  // `nuxt dev` runs Nitro behind its own proxy on a unix socket or named pipe, which only
  // local processes can open. The proxy appends the real client address as the last entry.
  const listening = (socket as { server?: { address?: () => unknown } } | undefined)?.server?.address?.()
  if (!production && typeof listening === 'string') {
    return getRequestHeader(event, 'x-forwarded-for')?.split(',').pop()?.trim()
  }
  return undefined
}

const gate = defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]!
  securityHeaders(event, path)

  const parent = (event.node.req as { __unenv__?: object }).__unenv__
  if (parent && admitted.has(parent)) {
    event.context.identity = admitted.get(parent)
    admitted.set(event.context, admitted.get(parent) ?? null)
    return
  }

  const decision = await authorize({
    method: event.method,
    path,
    host: getRequestHeader(event, 'host'),
    peer: peerAddress(event),
    origin: getRequestHeader(event, 'origin'),
    assertion: getRequestHeader(event, 'cf-access-jwt-assertion'),
    forwarded: proxyHeaders.some(name => getRequestHeader(event, name) !== undefined),
  }, settings())

  if (!decision.allow) {
    // No token contents or amounts in logs: status, method and a bounded path only.
    console.warn(`[access] denied ${decision.status} ${event.method} ${path.slice(0, 120)}`)
    // Plain text on purpose: a denied request must not render the app shell.
    setResponseStatus(event, decision.status)
    setResponseHeaders(event, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    return messages[decision.status] + '\n'
  }
  event.context.identity = decision.identity
  admitted.set(event.context, decision.identity)
})

export default defineNitroPlugin((nitro) => {
  nitro.h3App.stack.unshift({ route: '/', handler: gate })
  // One line at startup so a misconfigured instance says why it denies, instead of only 503s in the browser.
  const config = settings()
  const problem = configProblem(config)
  if (problem) console.warn(`[access] ${problem}`)
  else if (config.AUTH_MODE === 'local') {
    console.info(`[access] AUTH_MODE=local: no sign-in in the app; serving ${[...allowedOrigins(config)].join(', ')} only`)
  }
})
