import { createHash } from 'node:crypto'
import { desc, eq, inArray, sql } from 'drizzle-orm'
import type { Database } from '../client'
import { closeRevision, type Json } from '../schema'
import { monthStart } from './dates'

function canonicalJson(value: Json): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonicalJson(value[k]!)).join(',') + '}'
}
export type CloseInput = Pick<typeof closeRevision.$inferInsert, 'month' | 'policyVersion' | 'inputs' | 'results' | 'reason'>
  & Partial<Pick<typeof closeRevision.$inferInsert, 'id' | 'createdAt'>>

/** Appends a revision for the month (YYYY-MM or YYYY-MM-01). Identical content to the latest revision is a no-op. */
export async function insertCloseRevision(db: Database, input: CloseInput) {
  const month = monthStart(input.month)
  const { inputs, results, policyVersion } = input
  const contentHash = createHash('sha256').update(canonicalJson({ month, inputs, results, policyVersion })).digest('hex')
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'watchfloor.close.' + month}))`)
    const [previous] = await tx.select().from(closeRevision).where(eq(closeRevision.month, month)).orderBy(desc(closeRevision.revisionNo)).limit(1)
    if (previous?.contentHash === contentHash) return previous
    const [revision] = await tx.insert(closeRevision).values({ ...input, month, contentHash,
      supersedes: previous?.id, revisionNo: (previous?.revisionNo ?? 0) + 1 }).returning()
    return revision!
  })
}

/** Latest revision per requested month (YYYY-MM or YYYY-MM-01); months without a close are absent. */
export function latestRevisions(db: Database, months: string[]) {
  return db.selectDistinctOn([closeRevision.month]).from(closeRevision).where(inArray(closeRevision.month, months.map(monthStart)))
    .orderBy(closeRevision.month, desc(closeRevision.revisionNo))
}
