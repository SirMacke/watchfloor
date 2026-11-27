import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../client'
import { account, accountValuationMode, institution, observation, type NewObservation } from '../schema'
import { monthEnd } from './dates'

// Accounts open at the month's end with their valuation mode and latest account-total observation
// (selection per plan 5.2: latest effective date, then source precedence, recorded-at, id). Accounts in
// `components` mode get their pockets/positions from observationsForRange; pricing is the domain engine's job.
export function listAccountsWithLatest(db: Database, month: string) {
  const end = monthEnd(month)
  const latest = db.select().from(observation).where(and(eq(observation.accountId, account.id),
    eq(observation.scope, 'account_total'), lte(observation.effectiveDate, end)))
    .orderBy(desc(observation.effectiveDate), sql`case ${observation.sourceKind}
      when 'manual_override' then 0 when 'statement' then 1 when 'api' then 2 when 'psd2' then 2
      when 'import' then 3 when 'reconstructed' then 4 else 5 end`, desc(observation.recordedAt), desc(observation.id))
    .limit(1).as('latest')
  return db.select({ account, institution: institution.name, mode: accountValuationMode.mode, latest: {
    id: latest.id, effectiveDate: latest.effectiveDate, recordedAt: latest.recordedAt, amount: latest.amount, quantity: latest.quantity,
    unit: latest.unit, status: latest.status, sourceKind: latest.sourceKind, confidence: latest.confidence,
  } })
    .from(account).innerJoin(institution, eq(account.institutionId, institution.id))
    .leftJoin(accountValuationMode, and(eq(accountValuationMode.accountId, account.id), lte(accountValuationMode.effectiveFrom, end),
      or(isNull(accountValuationMode.effectiveTo), sql`${accountValuationMode.effectiveTo} > ${end}`)))
    .leftJoinLateral(latest, sql`true`).where(lte(account.openedOn, end)).orderBy(account.reportingClass, account.name, account.id)
}

export function observationsForRange(db: Database, accountIds: string[], from: string, to: string) {
  return db.select().from(observation).where(and(inArray(observation.accountId, accountIds),
    gte(observation.effectiveDate, from), lte(observation.effectiveDate, to)))
    .orderBy(observation.effectiveDate, observation.recordedAt, observation.id)
}

export async function upsertObservations(db: Database, observations: NewObservation[]) {
  if (!observations.length) return { inserted: 0, duplicates: 0 }
  return db.transaction(async tx => {
    let inserted = 0
    for (let i = 0; i < observations.length; i += 250) {
      const rows = await tx.insert(observation).values(observations.slice(i, i + 250)).onConflictDoNothing({
        target: [observation.accountId, observation.sourceKind, observation.sourceScope, observation.scope,
          observation.pocketId, observation.instrumentId, observation.sourceFingerprint],
      }).returning({ id: observation.id })
      inserted += rows.length
    }
    return { inserted, duplicates: observations.length - inserted }
  })
}
