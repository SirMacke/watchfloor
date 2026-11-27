// Bridges the database and the valuation engine (@watchfloor/domain) for month closes:
// loads the engine's ValuationData from the tables, and stores/reads engine close revisions.
import type * as domain from '@watchfloor/domain'
import { isNotNull } from 'drizzle-orm'
import type { Database } from '../client'
import {
  account, accountValuationMode, closeRevision, entity, fxRate, instrument, movement, observation, ownershipInterest, pocket, price, type Json,
} from '../schema'
import { insertCloseRevision } from './closes'

const CLASS: Record<string, domain.AccountType> = {
  cash: 'cash', broker: 'brokerage', company: 'companies', p2p: 'p2p', physical: 'physical', crypto: 'crypto', liability: 'liability',
}
const TIER: Record<string, domain.LiquidityTier> = { immediate: 1, days: 2, weeks: 2, months: 3, illiquid: 4, 'n/a': 5 }
const SOURCE: Record<string, domain.SourceKind> = {
  manual_override: 'manualOverride', statement: 'statement', api: 'api', psd2: 'psd2', import: 'import', reconstructed: 'reconstructed',
  derived: 'derived',
}
const FLOW: Record<string, domain.FlowType> = {
  income: 'income', spending: 'spending', transfer: 'transfer', investment_reallocation: 'investmentReallocation',
  debt_principal: 'debtPrincipal', interest: 'interest', fee: 'fee', tax: 'tax', dividend: 'dividend', refund: 'refund',
}
const INSTRUMENT_KIND = new Set(['security', 'fund', 'token', 'claim'])

/** Postgres timestamp text (either driver) → ISO 8601 with offset. */
export function isoInstant(value: string | Date) {
  if (value instanceof Date) return value.toISOString()
  const text = value.includes('T') ? value : value.replace(' ', 'T')
  const date = new Date(/[+-]\d{2}$/.test(text) ? text + ':00' : text)
  if (Number.isNaN(date.getTime())) throw new RangeError(`Unreadable timestamp ${JSON.stringify(value)}`)
  return date.toISOString()
}

/**
 * Everything the engine needs to value any month, from the database. Mapped: accounts (class, liquidity tier,
 * effective-dated modes, opened/closed lifecycle, freshness, maturity), entities, ownership interests on entities,
 * pockets, instruments, observations, prices, FX rates and transfer legs (for funds in transit).
 * Not mapped yet: the asset register, company statements and guarantees; physical and company accounts are
 * valued from their observations.
 */
export async function loadValuationData(db: Database): Promise<domain.ValuationData> {
  const [accounts, modes, entities, interests, pockets, instruments, observations, prices, fxRates, transfers] = await Promise.all([
    db.select().from(account).orderBy(account.id),
    db.select().from(accountValuationMode).orderBy(accountValuationMode.accountId, accountValuationMode.effectiveFrom),
    db.select().from(entity).orderBy(entity.id),
    db.select().from(ownershipInterest).where(isNotNull(ownershipInterest.entityId)).orderBy(ownershipInterest.id),
    db.select().from(pocket).orderBy(pocket.id),
    db.select().from(instrument).orderBy(instrument.id),
    db.select().from(observation).orderBy(observation.id),
    db.select().from(price).orderBy(price.id),
    db.select().from(fxRate).orderBy(fxRate.id),
    db.select().from(movement).where(isNotNull(movement.transferGroup)).orderBy(movement.id),
  ])
  const symbol = new Map(instruments.map(i => [i.id, i.symbol]))
  return {
    accounts: accounts.map((a): domain.Account => ({
      id: a.id, holderId: a.holderEntityId, type: CLASS[a.reportingClass]!, name: a.name, institutionId: a.institutionId,
      liquidityTier: TIER[a.liquidityTier] ?? 3, freshnessLimitDays: a.freshnessDays,
      valuationModes: modes.filter(m => m.accountId === a.id).map(m => ({ effectiveFrom: m.effectiveFrom, mode: m.mode })),
      lifecycle: [{ effectiveDate: a.openedOn, kind: 'opened' as const },
        ...(a.closedOn ? [{ effectiveDate: a.closedOn, kind: 'closed' as const }] : [])],
      ...(a.maturityDate ? { maturityDate: a.maturityDate } : {}),
    })),
    entities: entities.map((e): domain.Entity => e.kind === 'person'
      ? { id: e.id, name: e.name, kind: 'person', personId: e.personId! }
      : { id: e.id, name: e.name, kind: 'company' }),
    ownershipInterests: interests.map((o): domain.OwnershipInterest => ({
      id: o.id, ownerId: o.holderEntityId, target: { kind: 'entity', id: o.entityId! }, share: o.share, effectiveFrom: o.effectiveFrom,
      ...(o.effectiveTo ? { effectiveTo: o.effectiveTo } : {}),
    })),
    pockets: pockets.map(p => ({ id: p.id, accountId: p.accountId, currency: p.currency })),
    instruments: instruments.map((i): domain.Instrument => ({
      id: i.id, name: i.name, kind: (INSTRUMENT_KIND.has(i.kind) ? i.kind : 'security') as domain.Instrument['kind'],
      unit: i.symbol, quoteCurrency: i.quoteUnit, ...(i.chain ? { chain: i.chain } : {}),
    })),
    observations: observations.map((o): domain.Observation => {
      const scope = o.scope === 'pocket' ? { scope: 'pocket' as const, accountId: o.accountId, pocketId: o.pocketId! }
        : o.scope === 'position' ? { scope: 'position' as const, accountId: o.accountId, instrumentId: o.instrumentId! }
          : { scope: 'account' as const, accountId: o.accountId }
      const value = o.status === 'value'
        ? (o.amount !== null ? { status: 'value' as const, amount: o.amount } : { status: 'value' as const, quantity: o.quantity! })
        : { status: o.status === 'closed' ? 'closed' as const : 'zero' as const }
      return {
        id: o.id, effectiveDate: o.effectiveDate, recordedAt: isoInstant(o.recordedAt), sourceKind: SOURCE[o.sourceKind]!,
        fingerprint: o.sourceFingerprint, unit: o.unit, ...scope, ...value,
        ...(o.importRef ? { importRunId: o.importRef } : {}), ...(o.parserVersion ? { parserVersion: o.parserVersion } : {}),
        ...(o.sourceKind === 'manual_override' && o.reason ? { overrideReason: o.reason } : {}),
        ...(o.snapshotSetId ? { snapshotSetId: o.snapshotSetId, complete: o.complete } : {}),
      } as domain.Observation
    }),
    prices: prices.map(p => ({ id: p.id, instrumentId: p.instrumentId, effectiveDate: p.effectiveDate, recordedAt: isoInstant(p.recordedAt),
      unit: symbol.get(p.instrumentId) ?? p.unit, currency: p.unit, price: p.amount, provider: p.provider })),
    fxRates: fxRates.map(f => ({ id: f.id, effectiveDate: f.effectiveDate, recordedAt: isoInstant(f.recordedAt), fromCurrency: f.base,
      toCurrency: f.quote, rate: f.rate, provider: f.provider })),
    movements: transfers.map((m): domain.Movement => ({ id: m.id, accountId: m.accountId, effectiveDate: m.effectiveDate, amount: m.amount,
      currency: m.unit, flowType: FLOW[m.flowType]!, transferGroup: m.transferGroup!, fingerprint: m.sourceFingerprint })),
  }
}

// ─── Close revisions produced by the engine ──────────────────────────────────

export const ENGINE_FORMAT = 'domain-close-1'
const CLASS_KEYS = { cash: 'cash', brokerage: 'broker', companies: 'company', p2p: 'p2p', physical: 'physical', crypto: 'crypto' } as const

/** Display summary in the same shape as the demo dataset's revisions (numbers, for charts only). */
export function closeSummary(results: domain.MonthValuation) {
  const n = (value: string) => Math.round(Number(value) * 100) / 100
  const classes = Object.fromEntries(Object.entries(CLASS_KEYS).map(([from, to]) => [to, n(results.totals.byClass[from as domain.AssetClass])]))
  const gaps = results.accounts.filter(a => a.flags.incomplete || a.state === 'unknown').map(a => ({
    key: a.type === 'liability' ? 'liability' : CLASS_KEYS[a.type as domain.AssetClass], accountId: a.accountId,
    why: a.issues.map(i => i.kind).join(', ') || a.state,
  }))
  const state = results.complete ? 'closed' : results.accounts.some(a => a.state === 'unknown') ? 'unknown' : 'incomplete'
  return { classes, assets: n(results.totals.assets), liabilities: n(results.totals.liabilities), net: n(results.totals.netWorth), state, gaps }
}

/** Row values for an engine revision; `insertCloseRevision` numbers it and links `supersedes`. */
export function revisionRow(revision: domain.CloseRevision, reason: string) {
  return {
    month: revision.month, policyVersion: revision.policy.version, reason,
    ...(revision.createdAt ? { createdAt: revision.createdAt } : {}),
    inputs: { format: ENGINE_FORMAT, engineId: revision.id, inputCutoff: revision.inputCutoff, policy: revision.policy,
      contentHash: revision.contentHash, data: revision.inputs } as unknown as Json,
    results: { ...closeSummary(revision.results), valuation: revision.results } as unknown as Json,
  }
}

type RevisionRow = typeof closeRevision.$inferSelect
export const isEngineRevision = (row: Pick<RevisionRow, 'inputs'>) =>
  (row.inputs as { format?: string } | null)?.format === ENGINE_FORMAT

/** The engine revision stored in a row, or null for revisions written by other means (demo seed). */
export function revisionFromRow(row: RevisionRow, previous?: RevisionRow): domain.CloseRevision | null {
  if (!isEngineRevision(row)) return null
  const inputs = row.inputs as unknown as { engineId: string, inputCutoff: string, policy: domain.CloseRevision['policy'],
    contentHash: string, data: domain.ValuationData }
  const results = (row.results as unknown as { valuation: domain.MonthValuation }).valuation
  const prior = previous && isEngineRevision(previous) ? (previous.inputs as { engineId: string }).engineId : undefined
  return {
    id: inputs.engineId, month: row.month.slice(0, 7), revision: row.revisionNo, inputCutoff: inputs.inputCutoff, policy: inputs.policy,
    inputs: inputs.data, results, contentHash: inputs.contentHash, reason: row.reason, createdAt: isoInstant(row.createdAt),
    ...(prior ? { supersedes: prior } : {}),
  }
}

/** Publishes revisions in one transaction: either every month gets its new revision or none does. */
export async function publishCloseRevisions(db: Database, rows: ReturnType<typeof revisionRow>[]) {
  return db.transaction(async tx => {
    const out = []
    for (const row of rows) out.push(await insertCloseRevision(tx as unknown as Database, row))
    return out
  })
}
