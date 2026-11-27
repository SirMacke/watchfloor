// pnpm --filter @watchfloor/db seed:demo [--reset]
// Migrates the configured database (DATABASE_URL or the PG* variables, else PGlite in WATCHFLOOR_PGLITE_DIR or
// <repo>/.pglite)
// and loads the synthetic demo dataset. Re-running is a no-op; --reset drops all tables first.
import { createClient } from '../client'
import { demoClassTotals, resetDatabase, seedDemo } from './index'

const client = createClient()
try {
  if (process.argv.includes('--reset')) await resetDatabase(client.db)
  await client.migrate()
  const counts = await seedDemo(client.db)
  const inserted = Object.values(counts).reduce((a, b) => a + b, 0)
  console.log(`Demo seed (${client.driver}): ${inserted} rows inserted${inserted ? '' : ' (already loaded)'}`)
  for (const [table, n] of Object.entries(counts)) if (n) console.log(`  ${table.padEnd(26)} ${n}`)
  const totals = await demoClassTotals(client.db, '2026-11')
  console.log('Class totals 2026-11 (SEK):', Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Math.round(v)])))
} finally {
  await client.close()
}
