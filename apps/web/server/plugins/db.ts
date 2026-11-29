import { closeDatabase, initDatabase, invalidateReadModels } from '../services/db'
import { warmReadModel } from '../services/model'

/**
 * Opens the database when the server starts (migrations, demo seed; see services/db.ts) and keeps
 * the read models honest: a successful write request bumps the data version, so the next GET
 * rebuilds from the database instead of a cached valuation. Routes that store nothing (previews,
 * inspections; `KEEPS_READ_MODEL` in write/routes.ts) leave the model alone. After a write the new
 * model is built straight away in the background, so the page the browser asks for next finds it
 * ready or under way.
 */
export default defineNitroPlugin((nitro) => {
  initDatabase().catch((error: unknown) => {
    // `/_ready` stays 503 and API reads fail until the database answers; never log connection strings.
    console.error('[watchfloor] database unavailable:', error instanceof Error ? error.message : 'unknown error')
  })
  nitro.hooks.hook('afterResponse', (event) => {
    if (event.method === 'GET' || event.method === 'HEAD' || (event.node.res.statusCode ?? 500) >= 400) return
    if (event.context.keepsReadModel) return
    invalidateReadModels()
    warmReadModel()
  })
  nitro.hooks.hook('close', () => closeDatabase())
})
