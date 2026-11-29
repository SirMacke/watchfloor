// Bridges the database and the valuation engine (@watchfloor/domain) for month closes:
// loads the engine's ValuationData from the tables, and stores/reads engine close revisions.
import type * as domain from '@watchfloor/domain'
import Decimal from 'decimal.js'
import { isNotNull } from 'drizzle-orm'
import type { Database } from '../client'
import {
  account, accountValuationMode, asset, assetEvent, closeRevision, companyStatementLine, entity, fxRate, importFile, instrument, movement,
  observation, ownershipInterest, pocket, price, shareholderContribution, type Json,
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

type AssetRow = typeof asset.$inferSelect
type AssetEventRow = typeof assetEvent.$inferSelect
type StatementLineRow = typeof companyStatementLine.$inferSelect
type ContributionRow = typeof shareholderContribution.$inferSelect

const dec = (value: string | number) => new Decimal(value)
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** `asset.depreciation_rule` JSON → engine rule. `comps` and `manual` items are carried at cost until a mark. */
export function depreciationOf(rule: unknown): domain.Depreciation | undefined {
  const r = (rule ?? {}) as Record<string, unknown>
  const floor = r.floorPerUnit !== undefined ? { floorPerUnit: String(r.floorPerUnit) } : {}
  const months = Number(r.months ?? r.usefulLifeMonths)
  if (r.method === 'straight_line' && Number.isInteger(months) && months > 0) return { method: 'straightLine', usefulLifeMonths: months, ...floor }
  const rate = r.annualRate ?? r.rate
  if (r.method === 'declining_balance' && rate !== undefined) return { method: 'decliningBalance', annualRate: String(rate), ...floor }
  return undefined
}

/**
 * Register rows → engine assets and events. Asset events hold whole-lot amounts (README, Conventions); the engine takes
 * unit values, so a valuation is divided by the quantity held on its date and a comps price is multiplied by the rule's
 * `unitsPerRig` (components per register unit, default 1). A payout settles the latest earlier claim, in full.
 * The register has no recorded-at column, so events count as recorded at the start of their effective day (UTC).
 */
export function registerInputs(accounts: readonly { id: string, holderEntityId: string }[], assets: readonly AssetRow[],
  events: readonly AssetEventRow[]): { assets: domain.Asset[], assetEvents: domain.AssetEvent[] } {
  const holder = new Map(accounts.map(a => [a.id, a.holderEntityId]))
  const out: domain.Asset[] = []
  const mapped: domain.AssetEvent[] = []
  for (const row of [...assets].sort((a, b) => a.id.localeCompare(b.id))) {
    const holderId = holder.get(row.accountId)
    if (!holderId) continue
    const depreciation = depreciationOf(row.depreciationRule)
    out.push({ id: row.id, holderId, name: row.name, currency: row.unit, accountId: row.accountId, ...(depreciation ? { depreciation } : {}) })
    const unitsPerRig = Number(((row.depreciationRule ?? {}) as Record<string, unknown>).unitsPerRig ?? 1)
    const own = events.filter(e => e.assetId === row.id).sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id))
    let held = dec(0)
    let claim: string | undefined
    for (const e of own) {
      const common = { id: e.id, assetId: e.assetId, effectiveDate: e.effectiveDate, recordedAt: `${e.effectiveDate}T00:00:00Z`,
        ...(e.evidence ? { sourceRef: e.evidence } : {}) }
      if (e.kind === 'buy') {
        const quantity = e.quantity ?? row.quantity
        held = held.plus(quantity)
        mapped.push({ ...common, kind: 'buy', quantity, cost: e.amount ?? row.cost })
      } else if (e.kind === 'valuation' && e.amount !== null && held.gt(0)) {
        mapped.push({ ...common, kind: 'valuation', unitValue: dec(e.amount).div(held).toFixed() })
      } else if (e.kind === 'comps' && e.amount !== null) {
        mapped.push({ ...common, kind: 'comps', unitValues: [dec(e.amount).times(unitsPerRig).toFixed()] })
      } else if (e.kind === 'sale') {
        held = held.minus(e.quantity ?? held)
        mapped.push({ ...common, kind: 'disposal', ...(e.quantity ? { quantity: e.quantity } : {}), netProceeds: e.amount ?? '0',
          ...(e.movementId ? { movementId: e.movementId } : {}) })
      } else if (e.kind === 'write_off') {
        held = held.minus(e.quantity ?? held)
        mapped.push({ ...common, kind: 'writeOff', ...(e.quantity ? { quantity: e.quantity } : {}) })
      } else if (e.kind === 'insurance_claim' && e.amount !== null) {
        claim = e.id
        mapped.push({ ...common, kind: 'insuranceClaim', amount: e.amount })
      } else if (e.kind === 'insurance_payout' && e.amount !== null && claim) {
        mapped.push({ ...common, kind: 'settlement', claimId: claim, amount: e.amount, final: true, ...(e.movementId ? { movementId: e.movementId } : {}) })
      }
    }
  }
  return { assets: out, assetEvents: mapped }
}

const BAS_SECTION: Record<string, domain.BasSection> = {
  fixedAssets: 'fixedAssets', inventoryReceivables: 'currentAssets', shortTermInvestments: 'currentAssets', currentAssets: 'currentAssets',
  cashAndBank: 'cash', cash: 'cash', shareCapital: 'equity', shareholderContributions: 'equity', retainedEarnings: 'equity',
  currentYearResult: 'equity', priorYearResult: 'equity', otherEquity: 'equity', equity: 'equity', untaxedReserves: 'untaxedReserves', provisions: 'provisions',
  longTermLiabilities: 'longTermLiabilities', currentLiabilities: 'currentLiabilities', revenue: 'revenue', materials: 'materials', goods: 'materials',
  otherExternal: 'otherExternalCosts', otherExternalCosts: 'otherExternalCosts', personnel: 'personnel', depreciation: 'depreciation',
  financial: 'financialItems', financialItems: 'financialItems', appropriations: 'appropriations', tax: 'tax',
}
const PROFIT_SECTIONS = new Set(['revenue', 'materials', 'goods', 'otherExternal', 'otherExternalCosts', 'personnel', 'depreciation', 'financial',
  'financialItems', 'appropriations', 'tax'])
/** BAS classes 3-8 are the P&L and 1-2 the balance sheet; a line keyed by section (no account number) goes by its section. */
const isProfitLine = (line: StatementLineRow) => /^\d/.test(line.basAccount) ? /^[3-8]/.test(line.basAccount) : PROFIT_SECTIONS.has(line.section)

/**
 * Monthly `company_statement_line` rows → engine statements, one per company and month. Book equity (the closing figure)
 * is the sum of the equity lines. The bridge's opening is the previous statement's closing, the result is the month's
 * P&L, contributions are the `shareholder_contribution` rows dated in the month, and whatever else moved equity
 * (dividends, repayments of contributions) is `otherChanges`, so the bridge ties to the books. A statement is effective
 * on the month's last day and recorded when its import was (else at the start of that day, UTC).
 */
export function companyStatementsOf(lines: readonly StatementLineRow[], contributions: readonly ContributionRow[],
  importedAt: ReadonlyMap<string, string>): domain.CompanyStatement[] {
  const groups = new Map<string, StatementLineRow[]>()
  for (const line of lines) {
    const key = `${line.companyEntityId}|${line.periodMonth.slice(0, 7)}`
    groups.set(key, [...(groups.get(key) ?? []), line])
  }
  const out: domain.CompanyStatement[] = []
  const previousClosing = new Map<string, Decimal>()
  for (const key of [...groups.keys()].sort()) {
    const rows = groups.get(key)!.sort((a, b) => a.basAccount.localeCompare(b.basAccount))
    const [entityId, month] = key.split('|') as [string, string]
    const closing = rows.filter(l => !isProfitLine(l) && BAS_SECTION[l.section] === 'equity').reduce((t, l) => t.plus(l.amount), dec(0))
    const result = rows.filter(isProfitLine).reduce((t, l) => t.plus(l.amount), dec(0))
    const opening = previousClosing.get(entityId) ?? dec(0)
    const received = contributions.filter(c => c.companyEntityId === entityId && c.effectiveDate.startsWith(month))
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id))
      .map((c): domain.ShareholderContribution => ({ id: c.id, amount: dec(c.amount).toFixed(), conditional: c.conditional, effectiveDate: c.effectiveDate }))
    const other = closing.minus(opening).minus(result).minus(received.reduce((t, c) => t.plus(c.amount), dec(0)))
    previousClosing.set(entityId, closing)
    const imports = [...new Set(rows.flatMap(l => l.importRef ? [l.importRef] : []))].sort()
    const recorded = imports.map(id => importedAt.get(id)).filter((at): at is string => Boolean(at)).sort().at(-1)
    const effectiveDate = lastDay(month)
    out.push({
      id: `stmt:${entityId}:${month}`, entityId, month, currency: rows[0]!.unit, effectiveDate,
      recordedAt: recorded ?? `${effectiveDate}T00:00:00Z`, sourceKind: imports.length ? 'import' : 'statement',
      fingerprint: `company_statement:${entityId}:${month}`, ...(imports[0] ? { importRunId: imports[0] } : {}),
      lines: rows.map((l): domain.CompanyStatementLine => ({
        section: BAS_SECTION[l.section] ?? (isProfitLine(l) ? 'otherExternalCosts' : 'currentAssets'), accountCode: l.basAccount, label: l.label,
        statement: isProfitLine(l) ? 'profitAndLoss' : 'balanceSheet', amount: dec(l.amount).toFixed(),
      })),
      complete: rows.every(l => l.complete), reconciled: rows.every(l => l.reconciled),
      equity: {
        opening: opening.toFixed(), result: result.toFixed(), ...(received.length ? { contributions: received } : {}),
        ...(other.isZero() ? {} : { otherChanges: other.toFixed() }), closing: closing.toFixed(),
      },
    })
  }
  return out
}

/**
 * The owners whose shares count in this instance's totals: the person entities that hold accounts. A co-owner without
 * accounts of their own (the other half of a jointly owned asset) is outside the household. Undefined when no person
 * holds an account, which leaves the engine default (every owner counts).
 */
export function reportingOwners(data: Pick<domain.ValuationData, 'accounts' | 'entities'>): string[] | undefined {
  const persons = new Set((data.entities ?? []).filter(e => e.kind === 'person').map(e => e.id))
  const owners = [...new Set(data.accounts.map(a => a.holderId).filter(id => persons.has(id)))].sort()
  return owners.length ? owners : undefined
}

/**
 * Everything the engine needs to value any month, from the database: accounts (class, liquidity tier, effective-dated
 * modes, opened/closed lifecycle, freshness, maturity, the company a company account holds), entities, ownership
 * interests (on entities and on register assets), pockets, instruments, observations, prices, FX rates, transfer legs
 * (for funds in transit), the physical asset register with its events, and monthly company statements.
 * A physical account with register items is valued from the register; a company account linked to its company
 * (`account.company_entity_id`) is valued at book equity × ownership from the latest of its statements and equity
 * observations. Not mapped yet: guarantees.
 */
export async function loadValuationData(db: Database): Promise<domain.ValuationData> {
  const [accounts, modes, entities, interests, pockets, instruments, observations, prices, fxRates, transfers, assets, assetEvents, lines,
    contributions, imports] = await Promise.all([
    db.select().from(account).orderBy(account.id),
    db.select().from(accountValuationMode).orderBy(accountValuationMode.accountId, accountValuationMode.effectiveFrom),
    db.select().from(entity).orderBy(entity.id),
    db.select().from(ownershipInterest).orderBy(ownershipInterest.id),
    db.select().from(pocket).orderBy(pocket.id),
    db.select().from(instrument).orderBy(instrument.id),
    db.select().from(observation).orderBy(observation.id),
    db.select().from(price).orderBy(price.id),
    db.select().from(fxRate).orderBy(fxRate.id),
    db.select().from(movement).where(isNotNull(movement.transferGroup)).orderBy(movement.id),
    db.select().from(asset).orderBy(asset.id),
    db.select().from(assetEvent).orderBy(assetEvent.id),
    db.select().from(companyStatementLine).orderBy(companyStatementLine.id),
    db.select().from(shareholderContribution).orderBy(shareholderContribution.id),
    db.select({ id: importFile.id, createdAt: importFile.createdAt }).from(importFile).orderBy(importFile.id),
  ])
  const symbol = new Map(instruments.map(i => [i.id, i.symbol]))
  const register = registerInputs(accounts, assets, assetEvents)
  return {
    accounts: accounts.map((a): domain.Account => ({
      id: a.id, holderId: a.holderEntityId, type: CLASS[a.reportingClass]!, name: a.name, institutionId: a.institutionId,
      liquidityTier: TIER[a.liquidityTier] ?? 3, freshnessLimitDays: a.freshnessDays,
      valuationModes: modes.filter(m => m.accountId === a.id).map(m => ({ effectiveFrom: m.effectiveFrom, mode: m.mode })),
      lifecycle: [{ effectiveDate: a.openedOn, kind: 'opened' as const },
        ...(a.closedOn ? [{ effectiveDate: a.closedOn, kind: 'closed' as const }] : [])],
      ...(a.maturityDate ? { maturityDate: a.maturityDate } : {}),
      ...(a.companyEntityId ? { companyEntityId: a.companyEntityId } : {}),
    })),
    entities: entities.map((e): domain.Entity => e.kind === 'person'
      ? { id: e.id, name: e.name, kind: 'person', personId: e.personId! }
      : { id: e.id, name: e.name, kind: 'company' }),
    ownershipInterests: interests.filter(o => o.entityId || o.assetId).map((o): domain.OwnershipInterest => ({
      id: o.id, ownerId: o.holderEntityId, target: o.entityId ? { kind: 'entity', id: o.entityId } : { kind: 'asset', id: o.assetId! },
      share: o.share, effectiveFrom: o.effectiveFrom, ...(o.effectiveTo ? { effectiveTo: o.effectiveTo } : {}),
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
        ? (o.amount !== null ? { status: 'value' as const, amount: o.amount, ...(o.accrued !== null ? { accrued: o.accrued } : {}) }
            : { status: 'value' as const, quantity: o.quantity! })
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
    assets: register.assets,
    assetEvents: register.assetEvents,
    companyStatements: companyStatementsOf(lines, contributions, new Map(imports.map(i => [i.id, isoInstant(i.createdAt)]))),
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
