// Commit side of the import pipeline (plan §6): idempotent inserts keyed by source identity, statement lines
// replaced per company and month, and the import_file record, all in one transaction.
import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { Database } from '../client'
import { account, companyStatementLine, importFile, movement, observation, shareholderContribution, type NewObservation } from '../schema'

type NewMovement = typeof movement.$inferInsert
type NewStatementLine = Omit<typeof companyStatementLine.$inferInsert, 'importRef'>
type NewContribution = typeof shareholderContribution.$inferInsert

export async function findImportFile(db: Database, checksum: string, parser: string) {
  const [row] = await db.select().from(importFile).where(and(eq(importFile.checksum, checksum), eq(importFile.parser, parser))).limit(1)
  return row
}

/** Fingerprints among `fingerprints` already stored for the account under the source kind and scope. */
export async function existingFingerprints(db: Database, table: 'observation' | 'movement', accountId: string, sourceKind: 'import' | 'reconstructed',
  sourceScope: string, fingerprints: string[]) {
  const found = new Set<string>()
  const t = table === 'observation' ? observation : movement
  for (let i = 0; i < fingerprints.length; i += 500) {
    const rows = await db.select({ fp: t.sourceFingerprint }).from(t).where(and(eq(t.accountId, accountId), eq(t.sourceKind, sourceKind),
      eq(t.sourceScope, sourceScope), inArray(t.sourceFingerprint, fingerprints.slice(i, i + 500))))
    for (const row of rows) found.add(row.fp)
  }
  return found
}

export const statementLinesFor = (db: Database, companyEntityId: string, months: string[]) => months.length
  ? db.select().from(companyStatementLine).where(and(eq(companyStatementLine.companyEntityId, companyEntityId),
    inArray(companyStatementLine.periodMonth, months)))
  : Promise.resolve([])

export const contributionsFor = (db: Database, companyEntityId: string) =>
  db.select().from(shareholderContribution).where(eq(shareholderContribution.companyEntityId, companyEntityId))

const lineKey = (l: { periodMonth: string, basAccount: string }) => l.periodMonth + '|' + l.basAccount
const sameLine = (a: NewStatementLine, b: NewStatementLine) => a.label === b.label && a.section === b.section && a.unit === b.unit &&
  Number(a.amount) === Number(b.amount) && a.complete === b.complete && (a.reconciled ?? false) === (b.reconciled ?? false)

export interface ImportCommit {
  checksum: string
  parser: string
  parserVersion: string
  movements?: Omit<NewMovement, 'importRef'>[]
  observations?: Omit<NewObservation, 'importRef'>[]
  /** Lines for whole months of one company: a month in this list replaces that month's stored lines. */
  statement?: { companyEntityId: string, lines: NewStatementLine[] }
  /** Inserted unless a row with the same company, holder, date, amount and evidence exists. */
  contributions?: NewContribution[]
}

/**
 * Commits approved candidates. Re-committing the same file inserts nothing: rows are keyed by source identity,
 * unchanged statement lines are left alone, and the import_file row is reused.
 * A company's statement imported together with equity observations for one `company` account links that account to
 * the company (`account.company_entity_id`) if it has no link yet; an existing link is never changed.
 */
export async function commitImport(db: Database, input: ImportCommit) {
  return db.transaction(async tx => {
    const previous = await findImportFile(tx as unknown as Database, input.checksum, input.parser)
    const file = previous ?? (await tx.insert(importFile).values({ checksum: input.checksum, parser: input.parser,
      parserVersion: input.parserVersion, status: 'committed' }).returning())[0]!
    const inserted = { movements: 0, observations: 0, statementLines: 0, contributions: 0 }
    const updated = { statementLines: 0 }
    let duplicates = 0

    const movements = input.movements ?? []
    for (let i = 0; i < movements.length; i += 250) {
      const rows = await tx.insert(movement).values(movements.slice(i, i + 250).map(m => ({ ...m, importRef: file.id })))
        .onConflictDoNothing({ target: [movement.accountId, movement.sourceKind, movement.sourceScope, movement.sourceFingerprint] })
        .returning({ id: movement.id })
      inserted.movements += rows.length
    }
    duplicates += movements.length - inserted.movements

    const observations = input.observations ?? []
    for (let i = 0; i < observations.length; i += 250) {
      const rows = await tx.insert(observation).values(observations.slice(i, i + 250).map(o => ({ ...o, importRef: file.id })))
        .onConflictDoNothing({ target: [observation.accountId, observation.sourceKind, observation.sourceScope, observation.scope,
          observation.pocketId, observation.instrumentId, observation.sourceFingerprint] }).returning({ id: observation.id })
      inserted.observations += rows.length
    }
    duplicates += observations.length - inserted.observations

    if (input.statement) {
      const { companyEntityId, lines } = input.statement
      const accountIds = [...new Set(observations.map(o => o.accountId))]
      if (accountIds.length === 1) {
        await tx.update(account).set({ companyEntityId }).where(and(eq(account.id, accountIds[0]!), eq(account.reportingClass, 'company'),
          isNull(account.companyEntityId), ne(account.holderEntityId, companyEntityId)))
      }
      const months = [...new Set(lines.map(l => l.periodMonth))]
      const stored = await statementLinesFor(tx as unknown as Database, companyEntityId, months)
      const byKey = new Map(stored.map(l => [lineKey(l), l]))
      const incoming = new Set(lines.map(lineKey))
      const stale = stored.filter(l => !incoming.has(lineKey(l))).map(l => l.id)
      if (stale.length) await tx.delete(companyStatementLine).where(inArray(companyStatementLine.id, stale))
      updated.statementLines += stale.length
      for (const line of lines) {
        const existing = byKey.get(lineKey(line))
        if (!existing) {
          await tx.insert(companyStatementLine).values({ ...line, importRef: file.id })
          inserted.statementLines++
        } else if (!sameLine(existing, line)) {
          await tx.update(companyStatementLine).set({ ...line, importRef: file.id }).where(eq(companyStatementLine.id, existing.id))
          updated.statementLines++
        } else duplicates++
      }
    }

    if (input.contributions?.length) {
      const companies = [...new Set(input.contributions.map(c => c.companyEntityId))]
      const stored = (await Promise.all(companies.map(id => contributionsFor(tx as unknown as Database, id)))).flat()
      for (const c of input.contributions) {
        const match = stored.find(s => s.companyEntityId === c.companyEntityId && s.holderEntityId === c.holderEntityId &&
          s.effectiveDate === c.effectiveDate && Number(s.amount) === Number(c.amount) && s.evidence === (c.evidence ?? null))
        if (!match) {
          await tx.insert(shareholderContribution).values(c)
          inserted.contributions++
        } else if (Number(match.repaidAmount) !== Number(c.repaidAmount ?? 0) || match.conditional !== c.conditional) {
          await tx.update(shareholderContribution).set({ repaidAmount: c.repaidAmount ?? '0', conditional: c.conditional })
            .where(eq(shareholderContribution.id, match.id))
        } else duplicates++
      }
    }
    return { importId: file.id, reused: !!previous, inserted, updated, duplicates }
  })
}
