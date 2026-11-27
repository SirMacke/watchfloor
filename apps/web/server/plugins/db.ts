import { closeDatabase, initDatabase, invalidateReadModels } from '../services/db'

/**
 * Opens the database when the server starts (migrations, demo seed; see services/db.ts) and keeps
 * the read models honest: any successful write request bumps the data version, so the next GET
 * rebuilds from the database instead of a cached valuation.
 */
export default defineNitroPlugin((nitro) => {
  initDatabase().catch((error: unknown) => {
    // `/_ready` stays 503 and API reads fail until the database answers; never log connection strings.
    console.error('[watchfloor] database unavailable:', error instanceof Error ? error.message : 'unknown error')
  })
  nitro.hooks.hook('afterResponse', (event) => {
    if (event.method !== 'GET' && event.method !== 'HEAD' && (event.node.res.statusCode ?? 500) < 400) invalidateReadModels()
  })
  nitro.hooks.hook('close', () => closeDatabase())
})
