import { DataFolderInUse } from '@watchfloor/db'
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
  // After a change to server code the dev server starts the new worker while the old one still closes the folder.
  let retries = import.meta.dev ? 8 : 0
  const open = (): Promise<unknown> => initDatabase().catch((error: unknown) => {
    if (error instanceof DataFolderInUse) {
      if (retries-- > 0) return open()
      console.error(`[watchfloor] ${error.message}`)
      process.exit(1)
    }
    // `/_ready` stays 503 and API reads fail until the database answers; never log connection strings.
    console.error('[watchfloor] database unavailable:', error instanceof Error ? error.message : 'unknown error')
  })
  void open()
  // Nitro only logs a failed listen (a port in use). Without this the process stays, unreachable, with the database open.
  process.on('uncaughtException', (error: NodeJS.ErrnoException) => {
    if (error.syscall !== 'listen') return
    console.error(`[watchfloor] cannot listen (${error.message}); stopping.`)
    void closeDatabase().finally(() => process.exit(1))
  })
  nitro.hooks.hook('afterResponse', (event) => {
    if (event.method === 'GET' || event.method === 'HEAD' || (event.node.res.statusCode ?? 500) >= 400) return
    if (event.context.keepsReadModel) return
    invalidateReadModels()
    warmReadModel()
  })
  nitro.hooks.hook('close', () => closeDatabase())
})
