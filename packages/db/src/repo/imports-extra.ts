// Additive helpers for named imports, the raw-file archive, transfer linking, reconstruction and market-data jobs.
// Validation and authorisation happen in the caller; these functions only touch the database.
import { and, desc, eq, gte, inArray, isNull, like, lte, min, ne, or, sql } from 'drizzle-orm'
import type { Database } from '../client'
import { account, coverageInterval, entity, fxRate, importFile, institution, instrument, loanBookStatement, movement, observation, pocket, price } from '../schema'

// ─── Coverage ────────────────────────────────────────────────────────────────

/**
 * Records that an account's transactions are complete for a period (a bank statement lists every row). An
 * interval already stored for the same account and dates is left alone, so re-importing changes nothing.
 * Returns the number of intervals added.
 */
export async function recordCoverage(db: Database, rows: readonly { accountId: string, from: string, to: string, evidence: string }[]) {
  let added = 0
  for (const row of rows) {
    const existing = await db.select({ id: coverageInterval.id }).from(coverageInterval)
      .where(and(eq(coverageInterval.accountId, row.accountId), eq(coverageInterval.from, row.from), eq(coverageInterval.to, row.to),
        eq(coverageInterval.complete, true))).limit(1)
    if (existing.length) continue
    await db.insert(coverageInterval).values({ accountId: row.accountId, from: row.from, to: row.to, complete: true, evidence: row.evidence.slice(0, 200) })
    added += 1
  }
  return added
}

// ─── Import files and the archive ────────────────────────────────────────────

/** Records where the encrypted raw file lives (relative to the archive directory) and which master key wrapped it. */
export async function setImportArchive(db: Database, importId: string, archivedPath: string, keyVersion: string) {
  await db.update(importFile).set({ archivedPath, keyVersion }).where(eq(importFile.id, importId))
}

export const getImportFile = async (db: Database, id: string) =>
  (await db.select().from(importFile).where(eq(importFile.id, id)).limit(1))[0]

export const listImportFiles = (db: Database, limit = 50) =>
  db.select().from(importFile).orderBy(desc(importFile.createdAt), desc(importFile.id)).limit(limit)

/** The accounts and source scopes an import's movements were stored under (every commit of the same file counts). */
export const importedScopes = (db: Database, importId: string) =>
  db.selectDistinct({ accountId: movement.accountId, sourceScope: movement.sourceScope }).from(movement).where(eq(movement.importRef, importId))

// ─── Remembered source mappings ──────────────────────────────────────────────

/**
 * Which Watchfloor account earlier imports put each source into. Named imports store the source account ref in
 * `source_scope` (`<scopePrefix><ref>`), so the mapping is derived from evidence and needs no separate table.
 */
export async function importedSourceAccounts(db: Database, scopePrefix: string) {
  const pattern = scopePrefix.replace(/[\\%_]/g, '\\$&') + '%'
  const [moves, obs] = await Promise.all([
    db.selectDistinct({ accountId: movement.accountId, sourceScope: movement.sourceScope, unit: movement.unit }).from(movement)
      .where(like(movement.sourceScope, pattern)),
    db.selectDistinct({ accountId: observation.accountId, sourceScope: observation.sourceScope, unit: observation.unit }).from(observation)
      .where(and(like(observation.sourceScope, pattern), ne(observation.scope, 'position'))),
  ])
  const seen = new Set<string>()
  return [...moves, ...obs].filter(r => {
    const key = `${r.accountId}|${r.sourceScope}|${r.unit}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ─── Transfers ───────────────────────────────────────────────────────────────

/** Stored movements of the accounts keyed by source fingerprint, with their transfer group. */
export async function movementsByFingerprint(db: Database, accountIds: string[], fingerprints: string[]) {
  if (!accountIds.length || !fingerprints.length) return []
  const rows: { id: string, accountId: string, sourceFingerprint: string, transferGroup: string | null, sourceScope: string }[] = []
  for (let i = 0; i < fingerprints.length; i += 500) {
    rows.push(...await db.select({ id: movement.id, accountId: movement.accountId, sourceFingerprint: movement.sourceFingerprint,
      transferGroup: movement.transferGroup, sourceScope: movement.sourceScope }).from(movement)
      .where(and(inArray(movement.accountId, accountIds), inArray(movement.sourceFingerprint, fingerprints.slice(i, i + 500)))))
  }
  return rows
}

/** Movements without a transfer group in a currency and date range: candidates for the other leg of a transfer. */
export const unlinkedMovements = (db: Database, unit: string, from: string, to: string) =>
  db.select({ id: movement.id, accountId: movement.accountId, effectiveDate: movement.effectiveDate, amount: movement.amount,
    unit: movement.unit, flowType: movement.flowType, description: movement.description, sourceFingerprint: movement.sourceFingerprint })
    .from(movement)
    .where(and(eq(movement.unit, unit), isNull(movement.transferGroup), gte(movement.effectiveDate, from), lte(movement.effectiveDate, to),
      inArray(movement.flowType, ['transfer', 'income', 'spending'])))
    .orderBy(movement.effectiveDate, movement.id)

/**
 * Links transfer legs: sets the group and marks each leg a transfer (not income or spending). Legs that already
 * belong to a group are left alone, so linking twice changes nothing. Returns the number of legs updated.
 */
export async function linkTransferLegs(db: Database, links: { group: string, ids: string[] }[]) {
  let updated = 0
  for (const link of links) {
    if (!link.ids.length) continue
    const rows = await db.update(movement).set({ transferGroup: link.group, flowType: 'transfer', category: null })
      .where(and(inArray(movement.id, link.ids), isNull(movement.transferGroup))).returning({ id: movement.id })
    updated += rows.length
  }
  return updated
}

// ─── Reconstruction inputs ───────────────────────────────────────────────────

/** Non-position observations of the accounts, with the pocket currency, for anchors and precedence checks. */
export const observationsForAccounts = (db: Database, accountIds: string[]) => accountIds.length
  ? db.select({ id: observation.id, accountId: observation.accountId, scope: observation.scope, currency: pocket.currency,
    effectiveDate: observation.effectiveDate, amount: observation.amount, unit: observation.unit, status: observation.status,
    sourceKind: observation.sourceKind, recordedAt: observation.recordedAt })
    .from(observation).leftJoin(pocket, eq(pocket.id, observation.pocketId))
    .where(and(inArray(observation.accountId, accountIds), ne(observation.scope, 'position')))
  : Promise.resolve([])

export const movementsForAccounts = (db: Database, accountIds: string[]) => accountIds.length
  ? db.select({ accountId: movement.accountId, effectiveDate: movement.effectiveDate, amount: movement.amount, unit: movement.unit,
    flowType: movement.flowType, sourceFingerprint: movement.sourceFingerprint, sourceScope: movement.sourceScope })
    .from(movement).where(inArray(movement.accountId, accountIds))
  : Promise.resolve([])

export const accountsById = (db: Database, ids: string[]) => ids.length
  ? db.select().from(account).where(inArray(account.id, ids))
  : Promise.resolve([])

// ─── Market data ─────────────────────────────────────────────────────────────

/**
 * Currency codes the data uses: pockets, non-position observation units, movements, instrument quote units and
 * price units. The caller filters to the currencies it can fetch.
 */
export async function currenciesInUse(db: Database) {
  const [pockets, obs, moves, instruments, prices] = await Promise.all([
    db.selectDistinct({ unit: pocket.currency }).from(pocket),
    db.selectDistinct({ unit: observation.unit }).from(observation).where(ne(observation.scope, 'position')),
    db.selectDistinct({ unit: movement.unit }).from(movement),
    db.selectDistinct({ unit: instrument.quoteUnit }).from(instrument),
    db.selectDistinct({ unit: price.unit }).from(price),
  ])
  return [...new Set([...pockets, ...obs, ...moves, ...instruments, ...prices].map(r => r.unit))].sort()
}

/** Earliest dated evidence (observation or movement), or null for an empty database. */
export async function earliestEvidenceDate(db: Database) {
  const [[o], [m]] = await Promise.all([
    db.select({ d: min(observation.effectiveDate) }).from(observation),
    db.select({ d: min(movement.effectiveDate) }).from(movement),
  ])
  const dates = [o?.d, m?.d].filter((d): d is string => !!d).sort()
  return dates[0] ?? null
}

/**
 * Instruments that some account holds or held (a position row with a quantity), with the first and last day a
 * position row names them and whether the latest row of each account holding them still has a quantity. Market
 * price jobs price these and nothing else.
 */
export async function heldInstruments(db: Database) {
  const rows = await db.select({
    id: instrument.id, symbol: instrument.symbol, name: instrument.name, kind: instrument.kind, quoteUnit: instrument.quoteUnit,
    accountId: observation.accountId, date: observation.effectiveDate, quantity: observation.quantity, status: observation.status,
  }).from(observation).innerJoin(instrument, eq(instrument.id, observation.instrumentId))
    .where(eq(observation.scope, 'position')).orderBy(observation.effectiveDate, observation.recordedAt)
  const out = new Map<string, { id: string, symbol: string, name: string, kind: string, quoteUnit: string, from: string, to: string, held: Map<string, boolean> }>()
  for (const r of rows) {
    const quantity = r.status === 'value' && r.quantity !== null && Number(r.quantity) !== 0
    const entry = out.get(r.id) ?? { id: r.id, symbol: r.symbol, name: r.name, kind: r.kind, quoteUnit: r.quoteUnit, from: '', to: '', held: new Map() }
    if (quantity && (!entry.from || r.date < entry.from)) entry.from = r.date
    if (quantity && r.date > entry.to) entry.to = r.date
    entry.held.set(r.accountId, quantity)
    out.set(r.id, entry)
  }
  return [...out.values()].filter(e => e.from).map(({ held, ...e }) => ({ ...e, stillHeld: [...held.values()].some(Boolean) }))
}

export const instrumentById = async (db: Database, id: string) =>
  (await db.select().from(instrument).where(eq(instrument.id, id)).limit(1))[0]

/**
 * Stores a price entered by hand (provider `manual`). Unlike provider prices, entering another price for the same
 * day is a correction: it is stored as a new row, and the newest recorded row of a day wins in the valuation.
 * Entering the same figure again stores nothing.
 */
export async function insertManualPrice(db: Database, row: { instrumentId: string, effectiveDate: string, unit: string, amount: string }) {
  const [latest] = await db.select({ amount: price.amount }).from(price)
    .where(and(eq(price.instrumentId, row.instrumentId), eq(price.unit, row.unit), eq(price.provider, 'manual'), eq(price.effectiveDate, row.effectiveDate)))
    .orderBy(desc(price.recordedAt)).limit(1)
  if (latest && Number(latest.amount) === Number(row.amount)) return { inserted: false, corrected: false }
  await db.insert(price).values({ ...row, provider: 'manual' })
  return { inserted: true, corrected: !!latest }
}

/** The newest price of each instrument (any provider), by effective date and then by when it was recorded. */
export async function latestPrices(db: Database, instrumentIds: string[]) {
  if (!instrumentIds.length) return new Map<string, { date: string, amount: string, unit: string, provider: string }>()
  const rows = await db.select({ instrumentId: price.instrumentId, date: price.effectiveDate, amount: price.amount, unit: price.unit, provider: price.provider })
    .from(price).where(inArray(price.instrumentId, instrumentIds)).orderBy(price.effectiveDate, price.recordedAt)
  return new Map(rows.map(r => [r.instrumentId, { date: String(r.date).slice(0, 10), amount: r.amount, unit: r.unit, provider: r.provider }]))
}

/** Latest stored price date per instrument and provider. */
export async function latestPriceDates(db: Database, provider: string) {
  const rows = await db.select({ instrumentId: price.instrumentId, latest: sql<string>`max(${price.effectiveDate})` }).from(price)
    .where(eq(price.provider, provider)).groupBy(price.instrumentId)
  return new Map(rows.map(r => [r.instrumentId, String(r.latest).slice(0, 10)]))
}

/** Latest stored fix per base currency into `quote`, any provider. */
export async function latestFxDates(db: Database, quote: string) {
  const rows = await db.select({ base: fxRate.base, latest: sql<string>`max(${fxRate.effectiveDate})` }).from(fxRate)
    .where(eq(fxRate.quote, quote)).groupBy(fxRate.base)
  return new Map(rows.map(r => [r.base, String(r.latest).slice(0, 10)]))
}

type NewFx = typeof fxRate.$inferInsert
type NewPrice = typeof price.$inferInsert

/**
 * Inserts FX fixes that are not stored yet for the same pair, provider and date (the first stored value is kept,
 * so re-running a backfill inserts nothing). Returns inserted and skipped counts.
 */
export async function insertFxRates(db: Database, rows: Omit<NewFx, 'id'>[]) {
  if (!rows.length) return { inserted: 0, skipped: 0 }
  const dates = rows.map(r => r.effectiveDate).sort()
  const existing = await db.select({ base: fxRate.base, quote: fxRate.quote, provider: fxRate.provider, date: fxRate.effectiveDate }).from(fxRate)
    .where(and(inArray(fxRate.quote, [...new Set(rows.map(r => r.quote))]), inArray(fxRate.base, [...new Set(rows.map(r => r.base))]),
      gte(fxRate.effectiveDate, dates[0]!), lte(fxRate.effectiveDate, dates.at(-1)!)))
  const key = (r: { base: string, quote: string, provider: string, date: string }) => `${r.base}|${r.quote}|${r.provider}|${r.date}`
  const seen = new Set(existing.map(key))
  const fresh = rows.filter(r => {
    const k = key({ ...r, date: r.effectiveDate })
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  for (let i = 0; i < fresh.length; i += 500) await db.insert(fxRate).values(fresh.slice(i, i + 500))
  return { inserted: fresh.length, skipped: rows.length - fresh.length }
}

/** Inserts prices not stored yet for the same instrument, unit, provider and date. */
export async function insertPrices(db: Database, rows: Omit<NewPrice, 'id'>[]) {
  if (!rows.length) return { inserted: 0, skipped: 0 }
  const dates = rows.map(r => r.effectiveDate).sort()
  const existing = await db.select({ instrumentId: price.instrumentId, unit: price.unit, provider: price.provider, date: price.effectiveDate })
    .from(price).where(and(inArray(price.instrumentId, [...new Set(rows.map(r => r.instrumentId))]),
      gte(price.effectiveDate, dates[0]!), lte(price.effectiveDate, dates.at(-1)!)))
  const key = (r: { instrumentId: string, unit: string, provider: string, date: string }) => `${r.instrumentId}|${r.unit}|${r.provider}|${r.date}`
  const seen = new Set(existing.map(key))
  const fresh = rows.filter(r => {
    const k = key({ ...r, date: r.effectiveDate })
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  for (let i = 0; i < fresh.length; i += 500) await db.insert(price).values(fresh.slice(i, i + 500))
  return { inserted: fresh.length, skipped: rows.length - fresh.length }
}

/** Account, day and currency of the loan-book statements stored for these accounts. */
export const loanBookKeys = (db: Database, accountIds: string[]) => accountIds.length
  ? db.select({ accountId: loanBookStatement.accountId, effectiveDate: loanBookStatement.effectiveDate, currency: loanBookStatement.currency })
    .from(loanBookStatement).where(inArray(loanBookStatement.accountId, accountIds))
  : Promise.resolve([])

/**
 * Adds P2P loan-book statements (uninvested cash and principal at cost) for account, day and currency that have none
 * yet. A statement already stored for the same key is left as it is, so importing a file again changes nothing.
 */
export async function insertLoanBookStatements(db: Database, rows: readonly { accountId: string, effectiveDate: string, currency: string, cash: string, principal: string }[]) {
  if (!rows.length) return { inserted: 0, skipped: 0 }
  const key = (r: { accountId: string, effectiveDate: string, currency: string }) => `${r.accountId}|${r.effectiveDate}|${r.currency}`
  const seen = new Set((await loanBookKeys(db, [...new Set(rows.map(r => r.accountId))])).map(key))
  const fresh = rows.filter(r => {
    const k = key(r)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  for (let i = 0; i < fresh.length; i += 500) {
    await db.insert(loanBookStatement).values(fresh.slice(i, i + 500).map(r => ({ ...r, impairment: '0', impairmentEvidence: null, maturityBands: null, latePrincipal: null })))
  }
  return { inserted: fresh.length, skipped: rows.length - fresh.length }
}

/** Instruments with a symbol, any quote unit (a coin may be quoted in several currencies). */
export const instrumentsBySymbol = (db: Database, symbols: string[]) => symbols.length
  ? db.select().from(instrument).where(or(...symbols.map(s => eq(instrument.symbol, s))))
  : Promise.resolve([])

/** Id of the movement with this source identity (named imports always use source kind `import`). */
export async function movementIdBySource(db: Database, accountId: string, sourceScope: string, fingerprint: string) {
  const [row] = await db.select({ id: movement.id }).from(movement).where(and(eq(movement.accountId, accountId),
    eq(movement.sourceKind, 'import'), eq(movement.sourceScope, sourceScope), eq(movement.sourceFingerprint, fingerprint))).limit(1)
  return row?.id
}

/** Names of person entities (an importer may recognise transfers to the owner by name). */
export const personNames = async (db: Database) =>
  (await db.select({ name: entity.name }).from(entity).where(eq(entity.kind, 'person'))).map(r => r.name)

/** Open accounts with their institution's name. */
export const openAccountsWithInstitution = async (db: Database) =>
  db.select({ id: account.id, name: account.name, institution: institution.name }).from(account)
    .innerJoin(institution, eq(institution.id, account.institutionId)).where(isNull(account.closedOn))

// ─── Accrued interest written into notes (D-0030) ────────────────────────────

/**
 * Account totals whose note mentions accrued interest, with their account, oldest first, and for each the
 * value that replaced it (`revision_of`), if any. The caller reads the figures out of the note.
 */
export async function accruedNoteValues(db: Database) {
  const rows = await db.select({ observation, account: account.name, slug: account.slug, reportingClass: account.reportingClass })
    .from(observation).innerJoin(account, eq(observation.accountId, account.id))
    .where(and(eq(observation.scope, 'account_total'), eq(observation.status, 'value'), sql`${observation.reason} ilike '%accrued interest%'`))
    .orderBy(observation.effectiveDate, observation.accountId, observation.recordedAt, observation.id)
  const ids = rows.map(r => r.observation.id)
  const later = ids.length ? await db.select({ of: observation.revisionOf, accrued: observation.accrued }).from(observation)
    .where(inArray(observation.revisionOf, ids)) : []
  return rows.map(r => ({ ...r, replacedBy: later.filter(l => l.of === r.observation.id).map(l => ({ accrued: l.accrued })) }))
}

/**
 * Stores each value again with its accrued part named: a new row with the same account, date, amount and source
 * that revises the original (`revision_of`), so nothing is edited and the original stays as evidence. The
 * fingerprint is the original's plus `:accrued`, so a second run inserts nothing. Returns the number inserted.
 */
export async function insertAccruedRevisions(db: Database, rows: readonly { observationId: string, accrued: string }[], recordedAt: string) {
  return db.transaction(async (tx) => {
    let inserted = 0
    for (const row of rows) {
      const [original] = await tx.select().from(observation).where(eq(observation.id, row.observationId)).limit(1)
      if (!original || original.accrued !== null || original.amount === null) continue
      const { id: _id, revisionOf: _revisionOf, ...copy } = original
      const done = await tx.insert(observation).values({
        ...copy, accrued: row.accrued, recordedAt, sourceFingerprint: original.sourceFingerprint + ':accrued', revisionOf: original.id,
      }).onConflictDoNothing().returning({ id: observation.id })
      inserted += done.length
    }
    return inserted
  })
}
