import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import postgres from 'postgres'
import { drizzle as localDrizzle } from 'drizzle-orm/pglite'
import { migrate as migrateLocal } from 'drizzle-orm/pglite/migrator'
import { drizzle as serverDrizzle } from 'drizzle-orm/postgres-js'
import { migrate as migrateServer } from 'drizzle-orm/postgres-js/migrator'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { lockDataFolder } from './data-lock.mjs'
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
  /** A connection string. Default `DATABASE_URL`; without one, the `PG*` variables (see `serverConfigured`). */
  databaseUrl?: string
  dataDir?: string
  /** Folder with the drizzle SQL migrations; default `WATCHFLOOR_MIGRATIONS_DIR`, else this package's `migrations/`. */
  migrationsFolder?: string
}

/**
 * True when a Postgres server is configured: `DATABASE_URL`, or `PGHOST` with the other libpq variables (`PGPORT`,
 * `PGUSER`, `PGPASSWORD`, `PGDATABASE`), which postgres-js reads itself. Separate variables keep passwords out of
 * connection strings (deploy/README.md). When both are set, the URL's parts win.
 */
export function serverConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.DATABASE_URL || env.PGHOST)
}

type ServerOptions = postgres.Options<Record<string, postgres.PostgresType>>
function connectServer(url: string | undefined, options: ServerOptions = {}) {
  return url ? postgres(url, options) : postgres(options)
}

function resolveMigrations(options: ClientOptions) {
  return options.migrationsFolder ?? (process.env.WATCHFLOOR_MIGRATIONS_DIR || packagePath('../migrations/')) ?? 'migrations'
}

function serverClient(connection: postgres.Sql, migrationsFolder: string, close: () => Promise<void>): Client {
  const db = serverDrizzle(connection, { schema })
  return { db, driver: 'postgres', migrate: () => migrateServer(db, { migrationsFolder }), close }
}

/** Takes the lock on a PGlite directory on disk (`data-lock.mjs`); a database in memory needs none. */
function lockDirectory(dataDir: string): () => void {
  const path = dataDir.replace(/^file:\/\//, '')
  if (path.includes('://')) return () => {}
  return lockDataFolder(path, process.env.PORT ? `Watchfloor on port ${process.env.PORT}` : 'Watchfloor')
}

/** Throws `DataFolderInUse` when another process has the PGlite directory open. */
export function createClient(options: ClientOptions = {}): Client {
  const migrationsFolder = resolveMigrations(options)
  const url = options.databaseUrl ?? process.env.DATABASE_URL
  if (!options.memory && (url || serverConfigured())) {
    const connection = connectServer(url)
    return serverClient(connection, migrationsFolder, () => connection.end())
  }
  const directory = options.dataDir ?? process.env.WATCHFLOOR_PGLITE_DIR
  const inMemory = options.memory ?? (!directory && process.env.NODE_ENV === 'test')
  const dataDir = inMemory ? 'memory://' : directory || packagePath('../../../.pglite') || '.pglite'
  const unlock = lockDirectory(dataDir)
  const connection = new PGlite(dataDir, { extensions: { btree_gist } })
  const db = localDrizzle(connection, { schema })
  return { db, driver: 'pglite', migrate: () => migrateLocal(db, { migrationsFolder }), close: () => connection.close().finally(unlock) }
}

export const migrate = (client: Client) => client.migrate()

/**
 * A throwaway database for one test file. With a server configured (`serverConfigured`, as in CI) it creates a fresh
 * database `watchfloor_test_<pid>_<random>` on that server and drops it on `close()`, so test files run in parallel
 * without sharing rows; the configured database itself is never touched. The role needs CREATEDB. Without a server it
 * is in-memory PGlite. Call `migrate()` before use.
 */
export async function createTestClient(options: Pick<ClientOptions, 'migrationsFolder'> = {}): Promise<Client> {
  const migrationsFolder = resolveMigrations(options)
  if (!serverConfigured()) return createClient({ memory: true, migrationsFolder })
  const url = process.env.DATABASE_URL
  const quiet = { onnotice: () => {} }
  const admin = connectServer(url, { ...quiet, max: 1 })
  const name = `watchfloor_test_${process.pid}_${randomBytes(4).toString('hex')}`
  try {
    await admin.unsafe(`create database "${name}"`)
  } catch (error) {
    await admin.end()
    throw error
  }
  const connection = connectServer(url, { ...quiet, database: name, max: 4 })
  return serverClient(connection, migrationsFolder, async () => {
    try {
      await connection.end()
      await admin.unsafe(`drop database if exists "${name}" with (force)`)
    } finally {
      await admin.end()
    }
  })
}
