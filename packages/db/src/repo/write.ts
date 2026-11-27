// Write helpers for the web app's entry screens (accounts, manual values, tags, milestones, audit).
// Validation and authorisation happen in the caller; these functions only touch the database.
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../client'
import {
  account, accountValuationMode, auditEvent, closeRevision, entity, institution, instrument, milestone, movement, movementTag, observation,
  person, pocket, price, tag, type NewObservation,
} from '../schema'
import { monthEnd, monthStart } from './dates'

type AccountRow = typeof account.$inferInsert

/** One audit row. Never pass amounts: the audit log only records who did what to which record. */
export async function writeAudit(db: Database, event: { eventType: string, actorId: string, targetId?: string | null }) {
  await db.insert(auditEvent).values({ eventType: event.eventType, actorId: event.actorId, targetId: event.targetId ?? null })
}

/** Everything the entry forms need to offer choices. */
export async function entryContext(db: Database, today: string) {
  const [entities, institutions, accounts, modes, pockets, instruments, tags, milestones] = await Promise.all([
    db.select().from(entity).orderBy(entity.kind, entity.name),
    db.select().from(institution).orderBy(institution.name),
    db.select({ account, institution: institution.name }).from(account).innerJoin(institution, eq(account.institutionId, institution.id))
      .orderBy(account.reportingClass, account.name),
    db.select().from(accountValuationMode).orderBy(accountValuationMode.accountId, desc(accountValuationMode.effectiveFrom)),
    db.select().from(pocket).orderBy(pocket.accountId, pocket.currency),
    db.select().from(instrument).orderBy(instrument.symbol),
    db.select().from(tag).orderBy(tag.name),
    db.select().from(milestone).orderBy(milestone.date, milestone.id),
  ])
  const modeAt = (accountId: string) => modes.find(m => m.accountId === accountId && m.effectiveFrom <= today &&
    (!m.effectiveTo || m.effectiveTo > today))?.mode ?? modes.find(m => m.accountId === accountId)?.mode ?? 'total'
  return {
    entities, institutions, instruments, tags, milestones,
    accounts: accounts.map(({ account: a, institution: name }) => ({ ...a, institution: name, mode: modeAt(a.id),
      pockets: pockets.filter(p => p.accountId === a.id).map(p => ({ id: p.id, currency: p.currency })) })),
  }
}

export async function createEntity(db: Database, input: { name: string, kind: 'person' | 'company' }) {
  return db.transaction(async tx => {
    let personId: string | null = null
    if (input.kind === 'person') [{ id: personId }] = await tx.insert(person).values({ name: input.name }).returning({ id: person.id }) as [{ id: string }]
    const [row] = await tx.insert(entity).values({ name: input.name, kind: input.kind, personId }).returning()
    return row!
  })
}

/** Finds an institution by name (case-insensitive) or creates it. */
export async function ensureInstitution(db: Database, name: string) {
  const [found] = await db.select().from(institution).where(sql`lower(${institution.name}) = lower(${name})`).limit(1)
  if (found) return found
  const [row] = await db.insert(institution).values({ name }).returning()
  return row!
}

export async function createAccount(db: Database, input: Omit<AccountRow, 'id'> & { mode: 'total' | 'components', currencies: string[] }) {
  const { mode, currencies, ...row } = input
  return db.transaction(async tx => {
    const [created] = await tx.insert(account).values(row).returning()
    await tx.insert(accountValuationMode).values({ accountId: created!.id, mode, effectiveFrom: created!.openedOn })
    if (currencies.length) await tx.insert(pocket).values([...new Set(currencies)].map(currency => ({ accountId: created!.id, currency })))
    return created!
  })
}

export const getAccount = async (db: Database, id: string) => (await db.select().from(account).where(eq(account.id, id)).limit(1))[0]
export const getEntity = async (db: Database, id: string) => (await db.select().from(entity).where(eq(entity.id, id)).limit(1))[0]
export const findCompanyByName = async (db: Database, name: string) =>
  (await db.select().from(entity).where(and(eq(entity.kind, 'company'), eq(entity.name, name))).orderBy(entity.id).limit(1))[0]
export const getInstitution = async (db: Database, id: string) =>
  (await db.select().from(institution).where(eq(institution.id, id)).limit(1))[0]
export const accountPockets = (db: Database, accountId: string) =>
  db.select().from(pocket).where(eq(pocket.accountId, accountId)).orderBy(pocket.currency)

/** The valuation mode in force on a date. */
export async function accountModeAt(db: Database, accountId: string, date: string) {
  const [row] = await db.select().from(accountValuationMode).where(and(eq(accountValuationMode.accountId, accountId),
    lte(accountValuationMode.effectiveFrom, date), or(isNull(accountValuationMode.effectiveTo), sql`${accountValuationMode.effectiveTo} > ${date}`)))
    .limit(1)
  return row?.mode
}

/**
 * Updates account fields. A mode change is effective-dated: the mode in force on `modeFrom` ends there and
 * the new one starts (same-day changes replace the row), so earlier months keep their mode.
 */
export async function updateAccount(db: Database, id: string, patch: Partial<Omit<AccountRow, 'id'>>,
  modeChange?: { mode: 'total' | 'components', from: string }) {
  return db.transaction(async tx => {
    if (Object.keys(patch).length) await tx.update(account).set(patch).where(eq(account.id, id))
    if (modeChange) {
      const modes = await tx.select().from(accountValuationMode).where(eq(accountValuationMode.accountId, id))
        .orderBy(accountValuationMode.effectiveFrom)
      const current = modes.find(m => m.effectiveFrom <= modeChange.from && (!m.effectiveTo || m.effectiveTo > modeChange.from))
      if (current?.mode !== modeChange.mode) {
        const later = modes.filter(m => m.effectiveFrom > modeChange.from)
        if (later.length) await tx.delete(accountValuationMode).where(inArray(accountValuationMode.id, later.map(m => m.id)))
        if (current && current.effectiveFrom === modeChange.from) {
          await tx.update(accountValuationMode).set({ mode: modeChange.mode, effectiveTo: null }).where(eq(accountValuationMode.id, current.id))
        } else {
          if (current) await tx.update(accountValuationMode).set({ effectiveTo: modeChange.from }).where(eq(accountValuationMode.id, current.id))
          await tx.insert(accountValuationMode).values({ accountId: id, mode: modeChange.mode, effectiveFrom: modeChange.from })
        }
      }
    }
    const [row] = await tx.select().from(account).where(eq(account.id, id))
    return row!
  })
}

/** Adds a currency pocket; an existing pocket for the currency is returned unchanged. */
export async function ensurePocket(db: Database, accountId: string, currency: string) {
  const [found] = await db.select().from(pocket).where(and(eq(pocket.accountId, accountId), eq(pocket.currency, currency))).limit(1)
  if (found) return { pocket: found, created: false }
  const [row] = await db.insert(pocket).values({ accountId, currency }).returning()
  return { pocket: row!, created: true }
}

export async function ensureInstrument(db: Database, input: { symbol: string, name: string, kind: string, quoteUnit: string }) {
  const [found] = await db.select().from(instrument).where(and(eq(instrument.symbol, input.symbol), eq(instrument.quoteUnit, input.quoteUnit)))
    .orderBy(instrument.id).limit(1)
  if (found) return found
  const [row] = await db.insert(instrument).values({ ...input, chain: null }).returning()
  return row!
}

/**
 * Inserts manual observations. A row whose source identity exists is a duplicate (re-submitting the same value
 * is a no-op). A new value for a component and date that already has a value from the same source scope is
 * stored as a new row with `revision_of` pointing at the value it corrects.
 */
export async function insertManualObservations(db: Database, rows: NewObservation[]) {
  return db.transaction(async tx => {
    let inserted = 0, duplicates = 0, corrections = 0
    for (const row of rows) {
      const same = and(eq(observation.accountId, row.accountId), eq(observation.scope, row.scope),
        row.pocketId ? eq(observation.pocketId, row.pocketId) : isNull(observation.pocketId),
        row.instrumentId ? eq(observation.instrumentId, row.instrumentId) : isNull(observation.instrumentId),
        eq(observation.sourceKind, row.sourceKind), eq(observation.sourceScope, row.sourceScope ?? 'default'))
      const [exists] = await tx.select({ id: observation.id }).from(observation)
        .where(and(same, eq(observation.sourceFingerprint, row.sourceFingerprint))).limit(1)
      if (exists) { duplicates++; continue }
      const [previous] = await tx.select({ id: observation.id }).from(observation).where(and(same, eq(observation.effectiveDate, row.effectiveDate)))
        .orderBy(desc(observation.recordedAt), desc(observation.id)).limit(1)
      await tx.insert(observation).values({ ...row, revisionOf: previous?.id ?? null })
      inserted++
      if (previous) corrections++
    }
    return { inserted, duplicates, corrections }
  })
}

/** Inserts a price unless the same instrument, unit, provider, date and amount is already stored. */
export async function insertPrice(db: Database, row: typeof price.$inferInsert) {
  const [found] = await db.select({ id: price.id }).from(price).where(and(eq(price.instrumentId, row.instrumentId), eq(price.unit, row.unit),
    eq(price.provider, row.provider), eq(price.effectiveDate, row.effectiveDate), eq(price.amount, row.amount))).limit(1)
  if (found) return false
  await db.insert(price).values(row)
  return true
}

// ─── Tags, milestones, movements ─────────────────────────────────────────────

export async function createTag(db: Database, name: string) {
  const [found] = await db.select().from(tag).where(sql`lower(${tag.name}) = lower(${name})`).limit(1)
  if (found) return { tag: found, created: false }
  const [row] = await db.insert(tag).values({ name }).returning()
  return { tag: row!, created: true }
}

export async function setMovementTags(db: Database, movementId: string, tagIds: string[]) {
  return db.transaction(async tx => {
    await tx.delete(movementTag).where(eq(movementTag.movementId, movementId))
    if (tagIds.length) await tx.insert(movementTag).values([...new Set(tagIds)].map(tagId => ({ movementId, tagId })))
  })
}
export const getMovement = async (db: Database, id: string) => (await db.select().from(movement).where(eq(movement.id, id)).limit(1))[0]
export const tagsById = (db: Database, ids: string[]) => ids.length ? db.select().from(tag).where(inArray(tag.id, ids)) : Promise.resolve([])

export async function createMilestone(db: Database, row: { date: string, label: string, tagId: string | null }) {
  const [created] = await db.insert(milestone).values(row).returning()
  return created!
}
export async function deleteMilestone(db: Database, id: string) {
  const rows = await db.delete(milestone).where(eq(milestone.id, id)).returning({ id: milestone.id })
  return rows.length > 0
}

/** Movements of every account in a month, newest first, with account names and tag ids. */
export async function movementsInMonth(db: Database, month: string) {
  const rows = await db.select({ movement, account: account.name }).from(movement).innerJoin(account, eq(movement.accountId, account.id))
    .where(and(gte(movement.effectiveDate, monthStart(month)), lte(movement.effectiveDate, monthEnd(month))))
    .orderBy(desc(movement.effectiveDate), movement.id)
  const ids = rows.map(r => r.movement.id)
  const links = ids.length ? await db.select().from(movementTag).where(inArray(movementTag.movementId, ids)) : []
  return rows.map(({ movement: m, account: name }) => ({ ...m, account: name,
    tagIds: links.filter(l => l.movementId === m.id).map(l => l.tagId).sort() }))
}

// ─── Close revisions ─────────────────────────────────────────────────────────

/** Every revision, oldest first per month. */
export const allCloseRevisions = (db: Database) => db.select().from(closeRevision).orderBy(closeRevision.month, closeRevision.revisionNo)
