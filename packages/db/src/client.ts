import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import postgres from 'postgres'
import { drizzle as localDrizzle } from 'drizzle-orm/pglite'
import { migrate as migrateLocal } from 'drizzle-orm/pglite/migrator'
import { drizzle as serverDrizzle } from 'drizzle-orm/postgres-js'
import { migrate as migrateServer } from 'drizzle-orm/postgres-js/migrator'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import * as schema from './schema'

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>
export interface Client {
  db: Database
  driver: 'pglite' | 'postgres'
  migrate(): Promise<void>
  close(): Promise<void>
}

// Resolved lazily: when this package is bundled (the Nitro server), import.meta.url is not this
// file, so callers pass `migrationsFolder` / `dataDir` (or set the env vars) instead.
function packagePath(relative: string): string | undefined {
  try {
    return fileURLToPath(new URL(relative, import.meta.url))
  } catch {
    return undefined
  }
}

export interface ClientOptions {
  memory?: boolean
  databaseUrl?: string
  dataDir?: string
  /** Folder with the drizzle SQL migrations; default `WATCHFLOOR_MIGRATIONS_DIR`, else this package's `migrations/`. */
  migrationsFolder?: string
}

export function createClient(options: ClientOptions = {}): Client {
  const folder = options.migrationsFolder ?? (process.env.WATCHFLOOR_MIGRATIONS_DIR || packagePath('../migrations/'))
  const migrationsFolder = folder ?? 'migrations'
  const url = options.databaseUrl ?? process.env.DATABASE_URL
  if (url && !options.memory) {
    const connection = postgres(url)
    const db = serverDrizzle(connection, { schema })
    return { db, driver: 'postgres', migrate: () => migrateServer(db, { migrationsFolder }), close: () => connection.end() }
  }
  const directory = options.dataDir ?? process.env.WATCHFLOOR_PGLITE_DIR
  const inMemory = options.memory ?? (!directory && process.env.NODE_ENV === 'test')
  const connection = new PGlite(inMemory ? 'memory://' : directory || packagePath('../../../.pglite') || '.pglite', { extensions: { btree_gist } })
  const db = localDrizzle(connection, { schema })
  return { db, driver: 'pglite', migrate: () => migrateLocal(db, { migrationsFolder }), close: () => connection.close() }
}

export const migrate = (client: Client) => client.migrate()
