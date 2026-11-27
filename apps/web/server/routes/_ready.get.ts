import { databaseAnswers } from '../services/db'

/**
 * Container-local readiness probe. The security middleware admits this path
 * only for a direct loopback client and answers 404 to everyone else, so it
 * needs no Access token and is not reachable through the tunnel.
 *
 * Ready means the database answers a query (PGlite or Postgres).
 */
export default defineEventHandler(async (event) => {
  if (await databaseAnswers()) return { status: 'ok' }
  setResponseStatus(event, 503)
  return { status: 'unavailable' }
})
