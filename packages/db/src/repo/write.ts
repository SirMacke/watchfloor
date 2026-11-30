// Write helpers for the web app's entry screens (accounts, manual values, tags, milestones, audit).
// Validation and authorisation happen in the caller; these functions only touch the database.
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import type { Database } from '../client'
import {
  account, accountSlugAlias, accountValuationMode, auditEvent, closeRevision, entity, institution, instrument, milestone, movement, movementTag, observation,
  ownershipInterest, person, pocket, price, rule, tag, type Json, type NewObservation,
} from '../schema'
import { slugify, uniqueSlug } from '../slug'
import { monthEnd, monthStart } from './dates'

type AccountRow = typeof account.$inferInsert

/** One audit row. Never pass amounts: the audit log only records who did what to which record. */
export async function writeAudit(db: Database, event: { eventType: string, actorId: string, targetId?: string | null }) {
  await db.insert(auditEvent).values({ eventType: event.eventType, actorId: event.actorId, targetId: event.targetId ?? null })
}

/** Everything the entry forms need to offer choices. */
export async function entryContext(db: Database, today: string) {
  const [entities, institutions, accounts, modes, pockets, instruments, tags, milestones, interests] = await Promise.all([
    db.select().from(entity).orderBy(entity.kind, entity.name),
    db.select().from(institution).orderBy(institution.name),
    db.select({ account, institution: institution.name }).from(account).innerJoin(institution, eq(account.institutionId, institution.id))
      .orderBy(account.reportingClass, account.name),
    db.select().from(accountValuationMode).orderBy(accountValuationMode.accountId, desc(accountValuationMode.effectiveFrom)),
    db.select().from(pocket).orderBy(pocket.accountId, pocket.currency),
    db.select().from(instrument).orderBy(instrument.symbol),
    db.select().from(tag).orderBy(tag.name),
    db.select().from(milestone).orderBy(milestone.date, milestone.id),
    db.select().from(ownershipInterest).where(isNotNull(ownershipInterest.entityId)).orderBy(ownershipInterest.effectiveFrom, ownershipInterest.id),
  ])
  const pairs = [...new Set(interests.map(o => `${o.holderEntityId}|${o.entityId}`))]
  const modeAt = (accountId: string) => modes.find(m => m.accountId === accountId && m.effectiveFrom <= today &&
    (!m.effectiveTo || m.effectiveTo > today))?.mode ?? modes.find(m => m.accountId === accountId)?.mode ?? 'total'
  return {
    entities, institutions, instruments, tags, milestones,
    /** Each holder's share (a fraction) of each company: the interest in force today. */
    ownership: pairs.flatMap((pair) => {
      const row = inForce(interests.filter(o => `${o.holderEntityId}|${o.entityId}` === pair), today)
      return row ? [{ holderEntityId: row.holderEntityId, entityId: row.entityId!, share: row.share }] : []
    }),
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

/** A share with no known start counts from here: earlier than any account or statement the engine values. */
export const OWNERSHIP_FROM_START = '1900-01-01'
const SHARE_UNITS = 1e10
const shareUnits = (share: string) => Math.round(Number(share) * SHARE_UNITS)
/** The interest in force on a date (the latest started one); rows ordered by `effectiveFrom`. */
function inForce<T extends { effectiveFrom: string, effectiveTo: string | null }>(rows: T[], date: string) {
  return rows.filter(r => r.effectiveFrom <= date && (!r.effectiveTo || r.effectiveTo > date)).at(-1)
}

/**
 * Sets a holder's share (a fraction, 0 < share ≤ 1) of a company. The interest in force today is corrected in place,
 * so the share applies to every month that interest covers; a first interest counts from `OWNERSHIP_FROM_START`
 * (the whole history), and one that follows an ended interest starts today. Refused (`exceeded`) when the other
 * holders' shares would bring the company above 100 %, which the valuation engine rejects.
 */
export async function setOwnership(db: Database, input: { holderEntityId: string, entityId: string, share: string, today: string }) {
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(ownershipInterest).where(eq(ownershipInterest.entityId, input.entityId))
      .orderBy(ownershipInterest.effectiveFrom, ownershipInterest.id)
    const largest = new Map<string, number>()
    for (const r of rows) {
      if (r.holderEntityId !== input.holderEntityId) largest.set(r.holderEntityId, Math.max(largest.get(r.holderEntityId) ?? 0, shareUnits(r.share)))
    }
    if ([...largest.values()].reduce((a, b) => a + b, shareUnits(input.share)) > SHARE_UNITS) return { exceeded: true as const }
    const own = rows.filter(r => r.holderEntityId === input.holderEntityId)
    const current = inForce(own, input.today)
    if (current) {
      const changed = shareUnits(current.share) !== shareUnits(input.share)
      if (changed) await tx.update(ownershipInterest).set({ share: input.share }).where(eq(ownershipInterest.id, current.id))
      return { exceeded: false as const, id: current.id, changed }
    }
    const [created] = await tx.insert(ownershipInterest).values({ holderEntityId: input.holderEntityId, entityId: input.entityId, share: input.share,
      effectiveFrom: own.length ? input.today : OWNERSHIP_FROM_START }).returning({ id: ownershipInterest.id })
    return { exceeded: false as const, id: created!.id, changed: true }
  })
}

/** Finds an institution by name (case-insensitive) or creates it. */
export async function ensureInstitution(db: Database, name: string) {
  const [found] = await db.select().from(institution).where(sql`lower(${institution.name}) = lower(${name})`).limit(1)
  if (found) return found
  const [row] = await db.insert(institution).values({ name }).returning()
  return row!
}

/** Every slug in use: the accounts' current ones and the ones they had before a rename. */
async function takenSlugs(db: Database, except?: string) {
  const [current, retired] = await Promise.all([
    db.select({ slug: account.slug, id: account.id }).from(account),
    db.select({ slug: accountSlugAlias.slug, id: accountSlugAlias.accountId }).from(accountSlugAlias),
  ])
  return [...current, ...retired].filter(row => row.id !== except).map(row => row.slug)
}

/** The slug comes from the name (D-0025): `Demo Bank · Savings` → `demo-bank-savings`, with `-2`, `-3` on a clash. */
export async function createAccount(db: Database,
  input: Omit<AccountRow, 'id' | 'slug' | 'savingsOnly'> & { savingsOnly?: boolean, mode: 'total' | 'components', currencies: string[] }) {
  const { mode, currencies, ...row } = input
  return db.transaction(async tx => {
    const slug = uniqueSlug(slugify(row.name), await takenSlugs(tx))
    const [created] = await tx.insert(account).values({ ...row, slug }).returning()
    await tx.insert(accountValuationMode).values({ accountId: created!.id, mode, effectiveFrom: created!.openedOn })
    if (currencies.length) await tx.insert(pocket).values([...new Set(currencies)].map(currency => ({ accountId: created!.id, currency })))
    return created!
  })
}

export const getAccount = async (db: Database, id: string) => (await db.select().from(account).where(eq(account.id, id)).limit(1))[0]
/** An account by what a link or API call names it with: its slug, its id, or a slug it had before a rename. */
export async function findAccount(db: Database, ref: string) {
  const [row] = await db.select().from(account).where(or(eq(account.slug, ref), eq(account.id, ref)))
    .orderBy(sql`(${account.slug} = ${ref}) desc`).limit(1)
  if (row) return row
  const [alias] = await db.select({ account }).from(accountSlugAlias).innerJoin(account, eq(account.id, accountSlugAlias.accountId))
    .where(eq(accountSlugAlias.slug, ref)).limit(1)
  return alias?.account
}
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
 *
 * A new name gives a new slug. The old slug is kept as an alias of this account, so links to it still arrive
 * (D-0025); renaming back takes the old slug up again.
 */
export async function updateAccount(db: Database, id: string, patch: Partial<Omit<AccountRow, 'id' | 'slug'>>,
  modeChange?: { mode: 'total' | 'components', from: string }) {
  return db.transaction(async tx => {
    const reslug: { slug?: string } = {}
    if (patch.name !== undefined) {
      const [current] = await tx.select({ slug: account.slug }).from(account).where(eq(account.id, id))
      const slug = uniqueSlug(slugify(patch.name), await takenSlugs(tx, id))
      if (current && slug !== current.slug) {
        await tx.delete(accountSlugAlias).where(eq(accountSlugAlias.slug, slug))
        await tx.insert(accountSlugAlias).values({ slug: current.slug, accountId: id }).onConflictDoNothing()
        reslug.slug = slug
      }
    }
    if (Object.keys(patch).length) await tx.update(account).set({ ...patch, ...reslug }).where(eq(account.id, id))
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

/**
 * Every close revision without its pinned inputs. A revision's `inputs` holds the whole valuation data it was closed
 * with (megabytes on a real instance), and loading all of them ran the web process out of memory once a few dozen
 * months were closed. Only the `format` marker is kept, so `isEngineRevision` still works; anything that needs the
 * inputs themselves loads the months it needs with `closeRevisionsOf`.
 */
export const closeRevisionHeads = (db: Pick<Database, 'select'>) => db.select({
  id: closeRevision.id, month: closeRevision.month, revisionNo: closeRevision.revisionNo, supersedes: closeRevision.supersedes,
  policyVersion: closeRevision.policyVersion, results: closeRevision.results, contentHash: closeRevision.contentHash,
  reason: closeRevision.reason, createdAt: closeRevision.createdAt,
  inputs: sql<Json>`jsonb_build_object('format', ${closeRevision.inputs}->'format')`.as('inputs'),
}).from(closeRevision).orderBy(closeRevision.month, closeRevision.revisionNo)

/** The full revisions (with inputs) of the given months, oldest first per month. */
export const closeRevisionsOf = (db: Database, months: string[]) => months.length
  ? db.select().from(closeRevision).where(inArray(closeRevision.month, months.map(monthStart))).orderBy(closeRevision.month, closeRevision.revisionNo)
  : Promise.resolve([] as (typeof closeRevision.$inferSelect)[])

// ─── Own categorisation rules (D-0033) ──────────────────────────────────────

export type RuleRow = typeof rule.$inferSelect
export type RuleInput = Pick<typeof rule.$inferInsert, 'name' | 'matchers' | 'flowType' | 'category'> & { priority?: number, enabled?: boolean }

/** The instance's own rules in the order they are tried: priority, then id. */
export const listRules = (db: Database) => db.select().from(rule).orderBy(rule.priority, rule.id)
export const getRule = async (db: Database, id: string) => (await db.select().from(rule).where(eq(rule.id, id)).limit(1))[0]

/** A new rule after every rule there is, unless a priority is given. */
export async function createRule(db: Database, input: RuleInput) {
  const [last] = await db.select({ priority: sql<number>`coalesce(max(${rule.priority}), 0)::int` }).from(rule)
  const [row] = await db.insert(rule).values({ ...input, priority: input.priority ?? Number(last?.priority ?? 0) + 10 }).returning()
  return row!
}

export async function updateRule(db: Database, id: string, patch: Partial<RuleInput>) {
  const [row] = await db.update(rule).set(patch).where(eq(rule.id, id)).returning()
  return row
}

/** Deletes a rule; movements a rule classified when they were stored keep their category and lose the link. */
export async function deleteRule(db: Database, id: string) {
  return db.transaction(async tx => {
    await tx.update(movement).set({ ruleId: null }).where(eq(movement.ruleId, id))
    const rows = await tx.delete(rule).where(eq(rule.id, id)).returning({ id: rule.id })
    return rows.length > 0
  })
}
