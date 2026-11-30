import { sql } from 'drizzle-orm'
import type { Database } from '../client'
import * as s from '../schema'
import { closeRevisionHeads } from './write'

/**
 * Every row the read side of the web app needs, in one consistent read. The tables are small for a
 * personal instance (thousands of rows), so the app loads them once per data version and lets the
 * valuation engine do the filtering.
 */
export async function loadSnapshot(db: Database) {
  return db.transaction(async tx => {
    const [
      person, entity, institution, connection, account, accountSlugAlias, accountValuationMode, pocket, instrument, importFile, observation, price, fxRate, movement, movementSplit, tag, movementTag, milestone, coverageInterval, asset, ownershipInterest, assetEvent, companyStatementLine, shareholderContribution, loanBookStatement, loanBookEvent, closeRevision, plan, scenario, assumption, goal, rule,
    ] = await Promise.all([
      tx.select().from(s.person),
      tx.select().from(s.entity),
      tx.select().from(s.institution),
      tx.select().from(s.connection),
      tx.select().from(s.account),
      tx.select().from(s.accountSlugAlias),
      tx.select().from(s.accountValuationMode),
      tx.select().from(s.pocket),
      tx.select().from(s.instrument),
      tx.select().from(s.importFile),
      tx.select().from(s.observation),
      tx.select().from(s.price),
      tx.select().from(s.fxRate),
      tx.select().from(s.movement),
      tx.select().from(s.movementSplit),
      tx.select().from(s.tag),
      tx.select().from(s.movementTag),
      tx.select().from(s.milestone),
      tx.select().from(s.coverageInterval),
      tx.select().from(s.asset),
      tx.select().from(s.ownershipInterest),
      tx.select().from(s.assetEvent),
      tx.select().from(s.companyStatementLine),
      tx.select().from(s.shareholderContribution),
      tx.select().from(s.loanBookStatement),
      tx.select().from(s.loanBookEvent),
      closeRevisionHeads(tx),
      tx.select().from(s.plan),
      tx.select().from(s.scenario),
      tx.select().from(s.assumption),
      tx.select().from(s.goal),
      tx.select().from(s.rule),
    ])
    return { person, entity, institution, connection, account, accountSlugAlias, accountValuationMode, pocket, instrument, importFile, observation, price, fxRate, movement, movementSplit, tag, movementTag, milestone, coverageInterval, asset, ownershipInterest, assetEvent, companyStatementLine, shareholderContribution, loanBookStatement, loanBookEvent, closeRevision, plan, scenario, assumption, goal, rule }
  })
}
export type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>

/**
 * A cheap version stamp of the data the read side depends on: row counts plus the latest recorded-at
 * and created-at instants. It changes on every insert or delete; in-place updates are caught by the
 * caller bumping its own version after a write request.
 */
export async function dataFingerprint(db: Database): Promise<string> {
  const counted = ['account', 'account_slug_alias', 'account_valuation_mode', 'pocket', 'instrument', 'observation', 'price', 'fx_rate', 'movement',
    'movement_split', 'movement_tag', 'tag', 'milestone', 'coverage_interval', 'asset', 'ownership_interest', 'asset_event',
    'company_statement_line', 'shareholder_contribution', 'loan_book_statement', 'loan_book_event', 'close_revision', 'plan',
    'scenario', 'assumption', 'goal', 'connection', 'institution', 'entity', 'rule']
  const parts = counted.map(table => sql.raw(`(select count(*) from "${table}")::text`))
  const query = sql`select concat_ws(':', ${sql.join(parts, sql`, `)},
    (select max(recorded_at) from observation)::text, (select max(created_at) from close_revision)::text,
    (select max(recorded_at) from price)::text, (select max(recorded_at) from fx_rate)::text) as fingerprint`
  // postgres-js returns the rows array; PGlite returns { rows }.
  const result = await db.execute(query) as unknown
  const rows = (Array.isArray(result) ? result : (result as { rows?: unknown[] }).rows ?? []) as { fingerprint?: string }[]
  return String(rows[0]?.fingerprint ?? '')
}

/** Number of accounts; zero means a fresh database. */
export async function countAccounts(db: Database): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(s.account)
  return Number(row?.n ?? 0)
}

/** Round-trips a trivial query (readiness checks). */
export async function ping(db: Database): Promise<void> {
  await db.execute(sql`select 1`)
}
