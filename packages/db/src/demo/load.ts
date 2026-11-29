import { sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import type { Database } from '../client'
import { insertCloseRevision, latestRevisions } from '../repo/closes'
import * as s from '../schema'
import { buildDemoDataset, type DemoDataset } from './dataset'

const CHUNK = 400

async function insertAll(db: Database, table: PgTable, rows: object[]) {
  let inserted = 0
  for (let i = 0; i < rows.length; i += CHUNK) {
    const result = await db.insert(table).values(rows.slice(i, i + CHUNK) as never).onConflictDoNothing().returning()
    inserted += result.length
  }
  return inserted
}

/**
 * Loads the synthetic demo dataset. Idempotent: rows have deterministic ids, existing rows are
 * kept, and months that already have a close revision are skipped. Returns inserted row counts.
 */
export async function seedDemo(db: Database, dataset: DemoDataset = buildDemoDataset()) {
  const counts: Record<string, number> = {}
  await db.transaction(async tx => {
    const order: [string, PgTable, object[]][] = [
      ['person', s.person, dataset.person], ['entity', s.entity, dataset.entity], ['institution', s.institution, dataset.institution],
      ['connection', s.connection, dataset.connection], ['account', s.account, dataset.account],
      ['account_valuation_mode', s.accountValuationMode, dataset.accountValuationMode], ['pocket', s.pocket, dataset.pocket],
      ['instrument', s.instrument, dataset.instrument], ['import_file', s.importFile, dataset.importFile], ['fx_rate', s.fxRate, dataset.fxRate],
      ['price', s.price, dataset.price], ['observation', s.observation, dataset.observation], ['rule', s.rule, dataset.rule],
      ['movement', s.movement, dataset.movement], ['movement_split', s.movementSplit, dataset.movementSplit], ['tag', s.tag, dataset.tag],
      ['movement_tag', s.movementTag, dataset.movementTag], ['milestone', s.milestone, dataset.milestone],
      ['coverage_interval', s.coverageInterval, dataset.coverageInterval], ['asset', s.asset, dataset.asset],
      ['ownership_interest', s.ownershipInterest, dataset.ownershipInterest], ['asset_event', s.assetEvent, dataset.assetEvent],
      ['company_statement_line', s.companyStatementLine, dataset.companyStatementLine],
      ['shareholder_contribution', s.shareholderContribution, dataset.shareholderContribution],
      ['loan_book_statement', s.loanBookStatement, dataset.loanBookStatement], ['loan_book_event', s.loanBookEvent, dataset.loanBookEvent],
    ]
    for (const [name, table, rows] of order) counts[name] = await insertAll(tx, table, rows)
  })
  const months = [...new Set(dataset.closeRevision.map(r => r.month))]
  const closed = new Set((await latestRevisions(db, months)).map(r => r.month.slice(0, 7)))
  counts.close_revision = 0
  for (const revision of dataset.closeRevision) {
    if (closed.has(revision.month)) continue
    await insertCloseRevision(db, revision)
    counts.close_revision++
  }
  const tail: [string, PgTable, object[]][] = [['audit_event', s.auditEvent, dataset.auditEvent], ['plan', s.plan, dataset.plan],
    ['goal', s.goal, dataset.goal], ['scenario', s.scenario, dataset.scenario], ['assumption', s.assumption, dataset.assumption]]
  for (const [name, table, rows] of tail) counts[name] = await insertAll(db, table, rows)
  return counts
}

/**
 * The demo dataset as an instance looks before its first month close: the same accounts, values and
 * transactions, no closes. For tests and screenshots of the "nothing closed yet" pages.
 */
export function withoutCloses(dataset: DemoDataset): DemoDataset {
  return {
    ...dataset, closeRevision: [], auditEvent: dataset.auditEvent.filter(event => event.eventType !== 'close.published'),
    plan: dataset.plan.map(plan => ({ ...plan, closeRevisionId: null })),
  }
}

/** Drops every Watchfloor table and the migration journal. Close history cannot be deleted row by row, by design. */
export async function resetDatabase(db: Database) {
  await db.execute(sql`drop schema if exists drizzle cascade`)
  await db.execute(sql`drop schema public cascade`)
  await db.execute(sql`create schema public`)
}
