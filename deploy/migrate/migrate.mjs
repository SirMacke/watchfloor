// One-shot schema migration for the container image: `node migrate/migrate.mjs`.
//
// Connects with the MIGRATION role, applies packages/db/migrations with
// Drizzle's migrator (same journal and history table as `@watchfloor/db`), then, when
// WATCHFLOOR_APP_DB_USER is set, creates or updates the app's runtime role so it can read and
// write rows but never change the schema. Idempotent: running it again changes nothing.
//
// Connection: the libpq variables PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE (what the Compose
// stack sets; postgres-js reads them itself), or DATABASE_URL if set.
//
// Prints only the schema revision, never connection strings or passwords.
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { fileURLToPath } from 'node:url'

const url = process.env.DATABASE_URL || ''
if (!url && !process.env.PGHOST) {
  console.error('migrate: set PGHOST, PGUSER, PGPASSWORD and PGDATABASE (migration role), or DATABASE_URL')
  process.exit(2)
}
const appUser = process.env.WATCHFLOOR_APP_DB_USER || ''
const appPassword = process.env.WATCHFLOOR_APP_DB_PASSWORD || ''
if (appUser && !/^[a-z_][a-z0-9_]{0,62}$/.test(appUser)) {
  console.error('migrate: WATCHFLOOR_APP_DB_USER must be a lowercase identifier')
  process.exit(2)
}
if (appUser && appPassword.length < 24) {
  console.error('migrate: WATCHFLOOR_APP_DB_PASSWORD must be set (24+ characters) when WATCHFLOOR_APP_DB_USER is')
  process.exit(2)
}

const options = { max: 1, onnotice: () => {}, connect_timeout: 30 }
const sql = url ? postgres(url, options) : postgres(options)
try {
  const [{ current_user: migrator }] = await sql`select current_user`
  if (appUser && appUser === migrator) {
    throw new Error('the app role must differ from the migration role')
  }

  await migrate(drizzle(sql), {
    migrationsFolder: fileURLToPath(new URL('./migrations/', import.meta.url)),
  })

  if (appUser) {
    // format() quotes the identifier and the password literal server-side.
    const [{ exists }] = await sql`select exists (select 1 from pg_roles where rolname = ${appUser}) as exists`
    const verb = exists ? 'ALTER' : 'CREATE'
    const [{ stmt }] = await sql`
      select format('%s ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
                    ${verb}::text, ${appUser}::text, ${appPassword}::text) as stmt`
    await sql.unsafe(stmt)
    const role = sql(appUser)
    const owner = sql(migrator)
    await sql`grant connect on database ${sql(await currentDatabase())} to ${role}`
    await sql`grant usage on schema public to ${role}`
    await sql`grant select, insert, update, delete on all tables in schema public to ${role}`
    await sql`grant usage, select on all sequences in schema public to ${role}`
    await sql`alter default privileges for role ${owner} in schema public grant select, insert, update, delete on tables to ${role}`
    await sql`alter default privileges for role ${owner} in schema public grant usage, select on sequences to ${role}`
    // The app never needs the migration history, and must not be able to create objects.
    await sql`revoke create on schema public from ${role}`
    await sql`revoke all on schema drizzle from ${role}`
    console.log(`migrate: app role ${exists ? 'updated' : 'created'} (${appUser})`)
  }

  const [rev] = await sql`
    select count(*)::int as applied, max(created_at)::text as last_created_at,
           (select hash from drizzle.__drizzle_migrations order by created_at desc, id desc limit 1) as last_hash
      from drizzle.__drizzle_migrations`
  console.log(`migrate: schema revision applied=${rev.applied} last_created_at=${rev.last_created_at} last_hash=${rev.last_hash}`)
} catch (error) {
  console.error(`migrate: failed: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  await sql.end({ timeout: 5 })
}

async function currentDatabase() {
  const [{ db }] = await sql`select current_database() as db`
  return db
}
