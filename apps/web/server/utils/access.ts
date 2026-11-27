import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose'

/**
 * Request gate (plan §8). Pure and framework-free so it can be tested directly;
 * `server/middleware/00-security.ts` adapts it to Nitro.
 *
 * AUTH_MODE=cloudflare  Verify the `Cf-Access-Jwt-Assertion` header on every request.
 * AUTH_MODE=dev         No identity check; only for loopback clients outside production.
 * anything else         Deny everything (503).
 */
export interface AccessRequest {
  method: string
  path: string
  host?: string
  /** Socket peer address. Never taken from forwarding headers, which the caller controls. */
  peer?: string
  origin?: string
  assertion?: string
  /** True when the request carries proxy headers, i.e. did not originate inside the container. */
  forwarded?: boolean
}

export interface AccessConfig {
  AUTH_MODE?: string
  NODE_ENV?: string
  /** `<team>.cloudflareaccess.com` */
  CF_ACCESS_TEAM_DOMAIN?: string
  /** Access application audience tag. Comma-separated when several hostnames have their own application. */
  CF_ACCESS_AUD?: string
  /** Comma-separated origins allowed to send mutations, e.g. `https://wf.example.com,https://watchfloor.example.com`. */
  WATCHFLOOR_ORIGINS?: string
}

export interface Identity {
  subject: string
  email?: string
}

export type AccessDecision =
  | { allow: true; identity: Identity | null; readiness?: true }
  | { allow: false; status: 401 | 403 | 404 | 503 }

export const READY_PATH = '/_ready'

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i
const teamDomain = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/i
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS'])
const deny = (status: 401 | 403 | 404 | 503): AccessDecision => ({ allow: false, status })
const list = (value?: string) => (value ?? '').split(',').map(item => item.trim()).filter(Boolean)

/** Remote key set for an Access team, fetched from `/cdn-cgi/access/certs` and cached in memory. */
function remoteKeys(issuer: string) {
  let keys = jwksCache.get(issuer)
  if (!keys) {
    keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), {
      timeoutDuration: 5_000,
      // Access rotates signing keys every six weeks and publishes the next key in advance.
      cacheMaxAge: 10 * 60_000,
      // An unknown `kid` triggers at most one refetch per cooldown.
      cooldownDuration: 30_000,
    })
    jwksCache.set(issuer, keys)
  }
  return keys
}

const isLocal = (request: AccessRequest) =>
  !!request.peer && loopback.has(request.peer) && !!request.host && localHost.test(request.host)

/** Origins that may send mutations. Each entry must be a bare origin; https unless in dev mode. */
export function allowedOrigins(config: AccessConfig, host?: string): Set<string> {
  const dev = config.AUTH_MODE === 'dev'
  const candidates = list(config.WATCHFLOOR_ORIGINS)
  if (dev && !candidates.length && host) candidates.push(`http://${host}`)
  const origins = new Set<string>()
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate)
      if (url.origin === candidate && (url.protocol === 'https:' || (dev && url.protocol === 'http:'))) {
        origins.add(candidate)
      }
    } catch { /* not an origin: ignored, so a typo denies instead of widening */ }
  }
  return origins
}

export async function authorize(
  request: AccessRequest,
  config: AccessConfig,
  getKey: (issuer: string) => JWTVerifyGetKey = remoteKeys,
): Promise<AccessDecision> {
  // Container healthcheck: answers only to a direct loopback client, hidden from everything else.
  if (request.path === READY_PATH) {
    return isLocal(request) && !request.forwarded && safeMethods.has(request.method)
      ? { allow: true, identity: null, readiness: true }
      : deny(404)
  }

  let identity: Identity | null = null
  if (config.AUTH_MODE === 'dev') {
    if (config.NODE_ENV === 'production' || !isLocal(request)) return deny(403)
  } else if (config.AUTH_MODE === 'cloudflare') {
    const team = config.CF_ACCESS_TEAM_DOMAIN?.trim()
    const audience = list(config.CF_ACCESS_AUD)
    if (!team || !teamDomain.test(team) || !audience.length) return deny(503)
    if (!request.assertion) return deny(401)

    const issuer = `https://${team.toLowerCase()}`
    try {
      const { payload } = await jwtVerify(request.assertion, getKey(issuer), {
        issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'iat', 'exp'],
        clockTolerance: 5,
      })
      identity = { subject: payload.sub!, email: typeof payload.email === 'string' ? payload.email : undefined }
    } catch (error) {
      // A bad token is the caller's problem (401). Unreachable keys are ours (503). Both deny.
      const invalid = error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)
      return deny(invalid ? 401 : 503)
    }
  } else {
    return deny(503)
  }

  if (!safeMethods.has(request.method) &&
    !(request.origin && allowedOrigins(config, request.host).has(request.origin))) return deny(403)
  return { allow: true, identity }
}
