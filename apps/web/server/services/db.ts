/**
 * Database lifecycle for the server: one client per process, migrated on start and, for the demo
 * instance, seeded with the synthetic dataset when empty. `plugins/db.ts` starts it; services and
 * `/_ready` await it. The handle lives on globalThis so dev-server reloads reuse the open PGlite
 * directory instead of opening it twice.
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  buildDemoDataset, countAccounts, createClient, createTestClient, ping, seedDemo, serverConfigured, withoutCloses, type Client,
} from '@watchfloor/db'

export interface DatabaseOptions {
  /** In-memory PGlite. */
  memory?: boolean
  /** A throwaway database for tests: a fresh database on the configured server (CI), else in-memory PGlite. */
  ephemeral?: boolean
  /** Default `DATABASE_URL`, else the `PG*` variables; neither set means PGlite. */
  databaseUrl?: string
  dataDir?: string
  migrationsFolder?: string
  /** Seed the synthetic demo dataset when the database has no accounts. Default: `demoMode()`. */
  demo?: boolean
  /** `false` seeds the demo without its month closes (default: `WATCHFLOOR_DEMO_CLOSES` is not `0`). */
  demoCloses?: boolean
}

interface State { client?: Client; ready?: Promise<Client>; version: number }
const KEY = Symbol.for('watchfloor.database')
const state: State = ((globalThis as Record<symbol, unknown>)[KEY] ??= { version: 0 }) as State

/** `WATCHFLOOR_DEMO=1` serves the demo dataset; it defaults to on outside production builds. */
export function demoMode(): boolean {
  const flag = process.env.WATCHFLOOR_DEMO
  if (flag !== undefined && flag !== '') return flag === '1' || flag.toLowerCase() === 'true'
  return process.env.NODE_ENV !== 'production'
}

/** Nearest ancestor of the working directory that holds the pnpm workspace (the repo root in dev). */
function workspaceRoot(): string | undefined {
  for (let dir = process.cwd(); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir
    if (dirname(dir) === dir) return undefined
  }
}

/**
 * The bundled server cannot find files next to `@watchfloor/db`'s source, so paths are resolved from
 * the environment or the working directory: `WATCHFLOOR_MIGRATIONS_DIR`, else `packages/db/migrations`
 * in the workspace, else `migrate/migrations` next to the server (the container image layout).
 */
function migrationsFolder(): string | undefined {
  if (process.env.WATCHFLOOR_MIGRATIONS_DIR) return process.env.WATCHFLOOR_MIGRATIONS_DIR
  const root = workspaceRoot()
  const candidates = [root && join(root, 'packages/db/migrations'), resolve('migrate/migrations'), resolve('migrations')]
  return candidates.find((dir): dir is string => Boolean(dir) && existsSync(join(dir!, 'meta/_journal.json')))
}
/** `WATCHFLOOR_PGLITE_DIR`, else `.pglite` at the workspace root (gitignored), else `./.pglite`. */
const pgliteDirectory = () => process.env.WATCHFLOOR_PGLITE_DIR || join(workspaceRoot() ?? process.cwd(), '.pglite')

/**
 * Migrations run on start for PGlite, and for Postgres outside production. In production the
 * one-shot migrate job owns the schema and the app role cannot change it (deploy/migrate);
 * `WATCHFLOOR_MIGRATE_ON_START=1|0` overrides either way.
 */
function migrateOnStart(driver: Client['driver']) {
  const flag = process.env.WATCHFLOOR_MIGRATE_ON_START
  if (flag) return flag === '1' || flag.toLowerCase() === 'true'
  return driver === 'pglite' || process.env.NODE_ENV !== 'production'
}

export function initDatabase(options: DatabaseOptions = {}): Promise<Client> {
  state.ready ??= (async () => {
    const useServer = !options.memory && Boolean(options.databaseUrl || serverConfigured())
    const client = options.ephemeral
      ? await createTestClient({ migrationsFolder: options.migrationsFolder ?? migrationsFolder() })
      : createClient({
        memory: options.memory, databaseUrl: options.databaseUrl,
        dataDir: options.memory || useServer ? undefined : options.dataDir ?? pgliteDirectory(),
        migrationsFolder: options.migrationsFolder ?? migrationsFolder(),
      })
    try {
      if (migrateOnStart(client.driver)) await client.migrate()
      if (options.demo ?? demoMode()) {
        // WATCHFLOOR_DEMO_CLOSES=0 seeds the demo as it looks before its first month close.
        const unclosed = options.demoCloses === false || process.env.WATCHFLOOR_DEMO_CLOSES === '0'
        if (await countAccounts(client.db) === 0) await seedDemo(client.db, unclosed ? withoutCloses(buildDemoDataset()) : undefined)
      }
    } catch (error) {
      await client.close().catch(() => {})
      throw error
    }
    state.client = client
    return client
  })().catch((error) => {
    state.ready = undefined
    throw error
  })
  return state.ready
}

/** The migrated client; starts it with defaults if no plugin did. */
export const useDatabase = () => state.ready ?? initDatabase()

/** True when the database answers a trivial query. */
export async function databaseAnswers(): Promise<boolean> {
  try {
    const client = await Promise.race([
      useDatabase(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
    ])
    await ping(client.db)
    return true
  } catch {
    return false
  }
}

/** Bumped after every write request so cached read models are rebuilt. */
export const dataVersion = () => state.version
export function invalidateReadModels() {
  state.version++
}

export async function closeDatabase() {
  const ready = state.ready
  state.ready = undefined
  state.client = undefined
  if (ready) await (await ready.catch(() => undefined))?.close()
}
