/**
 * Container-local readiness probe. The security middleware admits this path
 * only for a direct loopback client and answers 404 to everyone else, so it
 * needs no Access token and is not reachable through the tunnel.
 *
 * When the API moves to Postgres, check database connectivity here.
 */
export default defineEventHandler(() => ({ status: 'ok' }))
