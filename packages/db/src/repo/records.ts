import { and, eq, gte, inArray, lte } from 'drizzle-orm'
import type { Database } from '../client'
import { asset, assetEvent, companyStatementLine, milestone, movement, movementSplit, movementTag, tag } from '../schema'
import { monthStart } from './dates'

export async function movementsForRange(db: Database, accountIds: string[], from: string, to: string) {
  const filter = and(inArray(movement.accountId, accountIds), gte(movement.effectiveDate, from), lte(movement.effectiveDate, to))
  const ids = db.select({ id: movement.id }).from(movement).where(filter)
  const rows = await db.select().from(movement).where(filter).orderBy(movement.effectiveDate, movement.id)
  if (!rows.length) return []
  const splits = await db.select().from(movementSplit).where(inArray(movementSplit.movementId, ids)).orderBy(movementSplit.id)
  const tags = await db.select().from(movementTag).where(inArray(movementTag.movementId, ids)).orderBy(movementTag.tagId)
  const byMovement = groupBy(splits, s => s.movementId)
  const tagLinks = groupBy(tags, t => t.movementId)
  return rows.map(row => ({ ...row, splits: byMovement.get(row.id) ?? [], tagIds: (tagLinks.get(row.id) ?? []).map(t => t.tagId) }))
}
export const listTags = (db: Database) => db.select().from(tag).orderBy(tag.name)
export const listMilestones = (db: Database) => db.select().from(milestone).orderBy(milestone.date, milestone.id)
export function companyStatement(db: Database, company: string, from: string, to: string) {
  return db.select().from(companyStatementLine).where(and(eq(companyStatementLine.companyEntityId, company),
    gte(companyStatementLine.periodMonth, monthStart(from)), lte(companyStatementLine.periodMonth, monthStart(to))))
    .orderBy(companyStatementLine.periodMonth, companyStatementLine.basAccount)
}
export async function assetsWithEvents(db: Database, accountIds?: string[]) {
  const holdings = await db.select().from(asset).where(accountIds && inArray(asset.accountId, accountIds)).orderBy(asset.purchaseDate, asset.id)
  if (!holdings.length) return []
  const events = await db.select().from(assetEvent).where(inArray(assetEvent.assetId, holdings.map(a => a.id)))
    .orderBy(assetEvent.effectiveDate, assetEvent.id)
  const byAsset = groupBy(events, e => e.assetId)
  return holdings.map(a => ({ ...a, events: byAsset.get(a.id) ?? [] }))
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(row)
  }
  return groups
}
