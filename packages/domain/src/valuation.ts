import type Decimal from 'decimal.js'
import { assetAt } from './assets'
import { byId, compareText, decimal, decimalString, Num, sum, ZERO } from './math'
import { normalizePolicy, ownershipAt, pickLatest, resolveFx } from './policy'
import type { ClosePolicy, ResolvedFx } from './policy'
import { transfersInTransit } from './movements'
import { asOf, daysBetween, dayOfInstant, effectiveDay, effectiveMs, eligible, monthEndCutoff } from './time'
import type { AsOf } from './time'
import { assetClasses } from './types'
import type {
  Account, AccountType, AssetClass, CloseInput, CompanyStatement, Currency, DecimalString, EffectiveDate, Instant, Month,
  Observation, OwnershipInterest, PriceQuote, SourceKind, ValuationData, ValuationMode,
} from './types'

/** Plan §5.1 history states, plus `excluded` for accounts already inside a company's equity. */
export type HistoryState = 'preOpening' | 'unknown' | 'zero' | 'closed' | 'value' | 'excluded'

export type IssueKind =
  | 'missingFx' | 'missingPrice' | 'unitMismatch' | 'unknownHistory' | 'staleFx' | 'staleValue'
  | 'equityBridgeMismatch' | 'incompleteStatement' | 'negativeEquityFloored'

/** Issues that exclude a value and make the month incomplete. */
export const INCOMPLETE_ISSUES: ReadonlySet<IssueKind> = new Set(['missingFx', 'missingPrice', 'unitMismatch', 'unknownHistory'])

export interface Issue {
  kind: IssueKind
  accountId?: string
  componentKey?: string
  currency?: Currency
  instrumentId?: string
  message: string
}

export interface Flags {
  stale: boolean
  carried: boolean
  incomplete: boolean
  estimated: boolean
}

export interface Provenance {
  observationIds: string[]
  snapshotSetIds: string[]
  priceIds: string[]
  fxRateIds: string[]
  statementIds: string[]
  assetEventIds: string[]
  movementIds: string[]
  guaranteeIds: string[]
}

export interface ComponentValuation {
  /** `account`, `pocket:<id>`, `position:<id>`, `equity:<entityId>` or `asset:<id>`. */
  key: string
  kind: 'account' | 'pocket' | 'position' | 'companyEquity' | 'asset'
  currency: Currency
  quantity?: DecimalString
  price?: DecimalString
  /** Gross native amount before the ownership share. */
  nativeAmount: DecimalString
  /** The part of `nativeAmount` that is accrued and not yet paid out (D-0030). Absent when there is none. */
  accruedNativeAmount?: DecimalString
  /** The owned base-currency value of the accrued part; absent when there is none or the component is excluded. */
  accruedBaseValue?: DecimalString
  ownershipShare: DecimalString
  ownedNativeAmount: DecimalString
  fxRate?: DecimalString
  /** Owned value in base currency; absent when the component is excluded. */
  baseValue?: DecimalString
  included: boolean
  effectiveDate?: EffectiveDate
  sourceKind?: SourceKind
  evidenceId?: string
  flags: Omit<Flags, 'incomplete'>
}

export interface NativeValue {
  currency: Currency
  /** Owned native amount of included components. */
  amount: DecimalString
  /** The part of `amount` that is accrued and not yet paid out. Absent when there is none. */
  accrued?: DecimalString
  /** Base per unit; absent only when every amount in the currency is zero. */
  fxRate?: DecimalString
  baseValue: DecimalString
}

export interface AccountValuation {
  accountId: string
  type: AccountType
  liquidityTier: Account['liquidityTier']
  state: HistoryState
  mode: ValuationMode
  ownershipShare: DecimalString
  /** Owned base-currency value (liabilities as positive outstanding); null when unknown. */
  value: DecimalString | null
  /** Contribution to net worth: value for assets, minus value for liabilities, 0 when not counted. */
  netWorthValue: DecimalString
  /**
   * The part of `value` that is accrued and not yet paid out, in base currency (D-0030): inside the value and
   * net worth, outside what can be withdrawn. Absent when there is none.
   */
  accrued?: DecimalString
  native: NativeValue[]
  components: ComponentValuation[]
  provenance: Provenance
  flags: Flags
  issues: Issue[]
  contingentExposure?: DecimalString
  outstandingConditionalContributions?: DecimalString
}

export interface TransitValuation {
  transferGroup: string
  accountId: string
  currency: Currency
  amount: DecimalString
  fxRate?: DecimalString
  baseValue?: DecimalString
  movementIds: string[]
}

export interface MonthValuation {
  month: Month
  cutoff: Instant
  inputCutoff: Instant
  baseCurrency: Currency
  timezone: string
  policyVersion: string
  accounts: AccountValuation[]
  inTransit: TransitValuation[]
  totals: {
    /** Cash includes funds in transit between own accounts. */
    byClass: Record<AssetClass, DecimalString>
    inTransit: DecimalString
    assets: DecimalString
    liabilities: DecimalString
    netWorth: DecimalString
    contingentExposure: DecimalString
    /** The part of `assets` that is accrued and not yet paid out (D-0030). Absent when there is none. */
    accrued?: DecimalString
  }
  /** Base currency per unit, for every currency the month converted. */
  fx: Record<Currency, { rate: DecimalString; fxRateId?: string; provider?: string; effectiveDate?: EffectiveDate }>
  complete: boolean
  flags: Flags
  issues: Issue[]
  provenance: Provenance
}

interface Context {
  month: Month
  data: ValuationData
  policy: ClosePolicy
  at: AsOf
  cutoffDay: string
  monthStart: string
  fxCache: Map<Currency, ResolvedFx | undefined>
  issues: Issue[]
  fxIds: Set<string>
}

function emptyProvenance(): Provenance {
  return { observationIds: [], snapshotSetIds: [], priceIds: [], fxRateIds: [], statementIds: [], assetEventIds: [], movementIds: [], guaranteeIds: [] }
}

function mergeProvenance(target: Provenance, source: Provenance): void {
  for (const key of Object.keys(target) as (keyof Provenance)[]) target[key].push(...source[key])
}

function finishProvenance(provenance: Provenance): Provenance {
  for (const key of Object.keys(provenance) as (keyof Provenance)[]) {
    provenance[key] = [...new Set(provenance[key])].sort(compareText)
  }
  return provenance
}

function fxFor(ctx: Context, currency: Currency, issue: Omit<Issue, 'kind' | 'message' | 'currency'>): ResolvedFx | undefined {
  if (!ctx.fxCache.has(currency)) {
    const fx = resolveFx(ctx.data.fxRates ?? [], currency, ctx.policy, ctx.at)
    ctx.fxCache.set(currency, fx)
    if (fx?.effectiveDate && daysBetween(effectiveDay(fx.effectiveDate, ctx.policy.timezone), ctx.cutoffDay) > ctx.policy.fxMaxAgeDays) {
      ctx.issues.push({ kind: 'staleFx', currency, message: `FX ${currency}/${ctx.policy.baseCurrency} is older than ${ctx.policy.fxMaxAgeDays} days` })
    }
  }
  const fx = ctx.fxCache.get(currency)
  if (!fx) {
    ctx.issues.push({ kind: 'missingFx', currency, ...issue, message: `No ${currency}/${ctx.policy.baseCurrency} rate on or before the cutoff` })
  } else if (fx.id) {
    ctx.fxIds.add(fx.id)
  }
  return fx
}

function freshness(ctx: Context, account: Account, date: EffectiveDate) {
  const day = effectiveDay(date, ctx.policy.timezone)
  const limit = account.freshnessLimitDays ?? ctx.policy.freshnessLimitDays[account.type]
  return { stale: daysBetween(day, ctx.cutoffDay) > limit, carried: day < ctx.monthStart }
}

function latestDated<T>(rows: readonly T[], ctx: Context, date: (row: T) => EffectiveDate): T | undefined {
  let best: T | undefined
  let bestMs = -Infinity
  for (const row of rows) {
    const ms = effectiveMs(date(row), ctx.policy.timezone)
    if (ms <= ctx.at.effective && ms >= bestMs) { best = row; bestMs = ms }
  }
  return best
}

function lifecycleState(account: Account, ctx: Context): 'preOpening' | 'closed' | 'open' | 'unknownOpening' {
  const events = account.lifecycle ?? []
  const opened = events.filter((event) => event.kind === 'opened')
  const past = [...events].filter((event) => effectiveMs(event.effectiveDate, ctx.policy.timezone) <= ctx.at.effective)
    .sort((a, b) => effectiveMs(a.effectiveDate, ctx.policy.timezone) - effectiveMs(b.effectiveDate, ctx.policy.timezone)
      || (a.kind === b.kind ? 0 : a.kind === 'opened' ? -1 : 1))
  const latest = past.at(-1)
  if (latest?.kind === 'closed') return 'closed'
  if (latest?.kind === 'opened') return 'open'
  if (opened.length > 0) return 'preOpening'
  return 'unknownOpening'
}

interface Draft {
  key: string
  kind: ComponentValuation['kind']
  currency: Currency
  native: Decimal
  quantity?: Decimal
  price?: Decimal
  /** The part of `native` that is accrued and not yet paid out. */
  accrued?: Decimal
  share: Decimal
  effectiveDate?: EffectiveDate
  sourceKind?: SourceKind
  evidenceId?: string
  estimated?: boolean
  /** Set when the value cannot be computed (missing price, unit mismatch). */
  excluded?: boolean
  stale?: boolean
  carried?: boolean
}

function componentFrom(ctx: Context, account: Account, draft: Draft): ComponentValuation {
  const owned = draft.native.times(draft.share)
  const fresh = draft.effectiveDate ? freshness(ctx, account, draft.effectiveDate) : { stale: false, carried: false }
  const flags = {
    stale: fresh.stale || Boolean(draft.stale), carried: fresh.carried || Boolean(draft.carried), estimated: Boolean(draft.estimated),
  }
  const base: ComponentValuation = {
    key: draft.key, kind: draft.kind, currency: draft.currency, nativeAmount: decimalString(draft.native),
    ownershipShare: decimalString(draft.share), ownedNativeAmount: decimalString(owned), included: false, flags,
  }
  if (draft.quantity) base.quantity = decimalString(draft.quantity)
  if (draft.price) base.price = decimalString(draft.price)
  const accrued = draft.accrued && !draft.accrued.isZero() ? draft.accrued : undefined
  if (accrued) base.accruedNativeAmount = decimalString(accrued)
  if (draft.effectiveDate) base.effectiveDate = draft.effectiveDate
  if (draft.sourceKind) base.sourceKind = draft.sourceKind
  if (draft.evidenceId) base.evidenceId = draft.evidenceId
  if (draft.excluded) return base
  if (owned.isZero()) return { ...base, included: true, baseValue: '0' }
  const fx = fxFor(ctx, draft.currency, { accountId: account.id, componentKey: draft.key })
  if (!fx) return base
  return {
    ...base, included: true, fxRate: decimalString(fx.rate), baseValue: decimalString(owned.times(fx.rate)),
    ...(accrued ? { accruedBaseValue: decimalString(accrued.times(draft.share).times(fx.rate)) } : {}),
  }
}

function observationDraft(ctx: Context, account: Account, obs: Observation, share: Decimal, provenance: Provenance): Draft | undefined {
  provenance.observationIds.push(obs.id)
  if (obs.snapshotSetId) provenance.snapshotSetIds.push(obs.snapshotSetId)
  const key = obs.scope === 'account' ? 'account' : obs.scope === 'pocket' ? `pocket:${obs.pocketId}` : `position:${obs.positionId ?? obs.instrumentId}`
  const kind = obs.scope === 'account' ? 'account' : obs.scope
  const estimated = obs.confidence === 'estimated' || obs.sourceKind === 'reconstructed' || obs.sourceKind === 'derived'
  const common = { key, kind, share, effectiveDate: obs.effectiveDate, sourceKind: obs.sourceKind, evidenceId: obs.id, estimated } as const
  if (obs.status === 'closed') return undefined
  if (obs.scope === 'pocket') {
    const pocket = ctx.data.pockets?.find((row) => row.id === obs.pocketId)
    if (!pocket || pocket.accountId !== account.id) throw new RangeError(`Unknown pocket ${obs.pocketId} on observation ${obs.id}`)
    if (pocket.currency !== obs.unit) throw new RangeError(`Observation ${obs.id} unit ${obs.unit} differs from pocket currency ${pocket.currency}`)
  }
  if (obs.status === 'zero') return { ...common, currency: obs.unit, native: ZERO }
  if (obs.amount !== undefined) {
    return { ...common, currency: obs.unit, native: decimal(obs.amount), ...(obs.accrued ? { accrued: decimal(obs.accrued) } : {}) }
  }
  if (obs.scope !== 'position') throw new RangeError(`Observation ${obs.id}: only positions can carry a quantity`)
  const quantity = decimal(obs.quantity!)
  const instrument = ctx.data.instruments?.find((row) => row.id === obs.instrumentId)
  const fallbackCurrency = instrument?.quoteCurrency ?? obs.unit
  if (quantity.isZero()) return { ...common, currency: fallbackCurrency, native: ZERO, quantity }
  const prices = (ctx.data.prices ?? []).filter((row) => row.instrumentId === obs.instrumentId && eligible(row, ctx.at))
  const price: PriceQuote | undefined = pickLatest(prices, ctx.policy.timezone)
  if (!price) {
    ctx.issues.push({ kind: 'missingPrice', accountId: account.id, componentKey: key, instrumentId: obs.instrumentId, message: `No price for ${obs.instrumentId} on or before the cutoff` })
    return { ...common, currency: fallbackCurrency, native: ZERO, quantity, excluded: true }
  }
  provenance.priceIds.push(price.id)
  if (price.unit !== obs.unit) {
    ctx.issues.push({ kind: 'unitMismatch', accountId: account.id, componentKey: key, instrumentId: obs.instrumentId, message: `Price ${price.id} is per ${price.unit}, position is in ${obs.unit}` })
    return { ...common, currency: price.currency, native: ZERO, quantity, excluded: true }
  }
  const unitPrice = decimal(price.price)
  return { ...common, currency: price.currency, native: quantity.times(unitPrice), quantity, price: unitPrice, stale: freshness(ctx, account, price.effectiveDate).stale }
}

interface SetInfo { id: string; effectiveDate: EffectiveDate; recordedAt: Instant; sourceKind?: SourceKind; members: Observation[] }

function selectComponents(ctx: Context, account: Account, observations: readonly Observation[]): { winners: Observation[]; set?: SetInfo } {
  const precedence = account.sourcePrecedence ?? ctx.policy.sourcePrecedence
  const tz = ctx.policy.timezone
  const sets = new Map<string, SetInfo>()
  for (const obs of observations) {
    if (!obs.complete || !obs.snapshotSetId) continue
    const set = sets.get(obs.snapshotSetId) ?? { id: obs.snapshotSetId, effectiveDate: obs.effectiveDate, recordedAt: obs.recordedAt, sourceKind: obs.sourceKind, members: [] }
    set.members.push(obs)
    if (effectiveMs(obs.effectiveDate, tz) > effectiveMs(set.effectiveDate, tz)) set.effectiveDate = obs.effectiveDate
    if (Date.parse(obs.recordedAt) > Date.parse(set.recordedAt)) set.recordedAt = obs.recordedAt
    sets.set(set.id, set)
  }
  for (const envelope of ctx.data.snapshotSets ?? []) {
    if (envelope.accountId !== account.id || !eligible(envelope, ctx.at)) continue
    const set = sets.get(envelope.id) ?? { id: envelope.id, effectiveDate: envelope.effectiveDate, recordedAt: envelope.recordedAt, members: [] }
    sets.set(envelope.id, { ...set, effectiveDate: envelope.effectiveDate, recordedAt: envelope.recordedAt, sourceKind: envelope.sourceKind })
  }
  const set = pickLatest([...sets.values()], tz, precedence)
  const setMs = set ? effectiveMs(set.effectiveDate, tz) : -Infinity
  const byKey = new Map<string, Observation[]>()
  for (const obs of observations) {
    const inSet = obs.complete && obs.snapshotSetId !== undefined && sets.has(obs.snapshotSetId)
    if (inSet ? obs.snapshotSetId !== set?.id : effectiveMs(obs.effectiveDate, tz) < setMs) continue
    const key = obs.scope === 'pocket' ? `pocket:${obs.pocketId}` : obs.scope === 'position' ? `position:${obs.positionId ?? obs.instrumentId}` : 'account'
    byKey.set(key, [...(byKey.get(key) ?? []), obs])
  }
  const winners = [...byKey.keys()].sort(compareText).map((key) => pickLatest(byKey.get(key)!, tz, precedence)!)
  return set ? { winners, set } : { winners }
}

function statementEquity(statement: CompanyStatement, ctx: Context, accountId: string): Decimal {
  const equity = statement.equity
  const bridge = decimal(equity.opening).plus(decimal(equity.result))
    .plus(sum((equity.contributions ?? []).map((row) => decimal(row.amount))))
    .minus(decimal(equity.dividends ?? '0'))
    .minus(decimal(equity.contributionRepayments ?? '0'))
    .plus(decimal(equity.otherChanges ?? '0'))
  if (equity.closing === undefined) return bridge
  const closing = decimal(equity.closing)
  if (!closing.eq(bridge)) {
    ctx.issues.push({ kind: 'equityBridgeMismatch', accountId, message: `Statement ${statement.id}: closing equity ${equity.closing} differs from the bridge ${decimalString(bridge)}` })
  }
  return closing
}

function valueAccount(account: Account, ctx: Context, excludedHolders: ReadonlySet<string>): AccountValuation {
  const tz = ctx.policy.timezone
  const provenance = emptyProvenance()
  const issueStart = ctx.issues.length
  const mode = latestDated(account.valuationModes ?? [], ctx, (row) => row.effectiveFrom)?.mode ?? 'total'
  const targets: OwnershipInterest['target'][] = [{ kind: 'account', id: account.id }]
  if (account.companyEntityId) targets.push({ kind: 'entity', id: account.companyEntityId })
  targets.push({ kind: 'entity', id: account.holderId })
  const share = ownershipAt(ctx.data.ownershipInterests ?? [], targets, account.holderId, ctx.at.effective, ctx.policy)
  const result = (state: HistoryState, components: ComponentValuation[] = [], extra: Partial<AccountValuation> = {}): AccountValuation => {
    const issues = ctx.issues.slice(issueStart)
    const counted = state === 'value' || state === 'zero'
    const included = components.filter((row) => row.included)
    const native = new Map<Currency, { amount: Decimal; base: Decimal; accrued: Decimal; fxRate?: DecimalString }>()
    for (const row of included) {
      const entry = native.get(row.currency) ?? { amount: ZERO, base: ZERO, accrued: ZERO }
      const next: { amount: Decimal; base: Decimal; accrued: Decimal; fxRate?: DecimalString } = {
        amount: entry.amount.plus(row.ownedNativeAmount), base: entry.base.plus(row.baseValue!),
        accrued: row.accruedNativeAmount ? entry.accrued.plus(decimal(row.accruedNativeAmount).times(row.ownershipShare)) : entry.accrued,
      }
      const rate = entry.fxRate ?? row.fxRate ?? (row.currency === ctx.policy.baseCurrency ? '1' : undefined)
      if (rate) next.fxRate = rate
      native.set(row.currency, next)
    }
    const value = counted ? sum(included.map((row) => decimal(row.baseValue!))).plus(extra.value ? decimal(extra.value) : ZERO) : ZERO
    const nativeValues = [...native].sort(([a], [b]) => compareText(a, b)).map(([currency, entry]) => {
      const row: NativeValue = { currency, amount: decimalString(entry.amount), baseValue: decimalString(entry.base) }
      if (!entry.accrued.isZero()) row.accrued = decimalString(entry.accrued)
      if (entry.fxRate) row.fxRate = entry.fxRate
      return row
    })
    const accrued = counted ? sum(included.flatMap((row) => (row.accruedBaseValue ? [decimal(row.accruedBaseValue)] : []))) : ZERO
    for (const row of included) if (row.fxRate && row.currency !== ctx.policy.baseCurrency) {
      const fx = ctx.fxCache.get(row.currency)
      if (fx?.id) provenance.fxRateIds.push(fx.id)
    }
    const flags: Flags = {
      stale: included.some((row) => row.flags.stale),
      carried: included.some((row) => row.flags.carried),
      estimated: included.some((row) => row.flags.estimated) || Boolean(extra.flags?.estimated),
      incomplete: state === 'unknown' || issues.some((issue) => INCOMPLETE_ISSUES.has(issue.kind)),
    }
    if (flags.stale) issues.push({ kind: 'staleValue', accountId: account.id, message: 'A carried value is older than the freshness limit' })
    const { flags: _flags, value: _value, ...rest } = extra
    return {
      accountId: account.id, type: account.type, liquidityTier: account.liquidityTier, state, mode,
      ownershipShare: decimalString(share), value: state === 'unknown' ? null : decimalString(value),
      netWorthValue: decimalString(counted ? (account.type === 'liability' ? value.neg() : value) : ZERO),
      ...(accrued.isZero() ? {} : { accrued: decimalString(accrued) }),
      native: counted ? nativeValues : [], components, provenance: finishProvenance(provenance), flags, issues, ...rest,
    }
  }

  const life = lifecycleState(account, ctx)
  if (life === 'preOpening') return result('preOpening')
  if (life === 'closed') return result('closed')
  if (excludedHolders.has(account.holderId) && !account.companyEntityId) return result('excluded')

  const observations = byId(ctx.data.observations).filter((obs) => obs.accountId === account.id && eligible(obs, ctx.at))
  const precedence = account.sourcePrecedence ?? ctx.policy.sourcePrecedence

  // Physical asset register (plan §5.1 asset, asset_event).
  const assets = byId(ctx.data.assets).filter((asset) => asset.accountId === account.id)
  if (account.type === 'physical' && assets.length > 0) {
    const components: ComponentValuation[] = []
    for (const asset of assets) {
      const valued = assetAt(asset, ctx.data.assetEvents ?? [], ctx.data.ownershipInterests ?? [], ctx.policy, ctx.at)
      if (valued.eventIds.length === 0) continue
      provenance.assetEventIds.push(...valued.eventIds)
      const assetShare = decimal(valued.ownershipShare)
      const gross = decimal(valued.carryingValue).plus(decimal(valued.insuranceReceivable))
      const draft: Draft = { key: `asset:${asset.id}`, kind: 'asset', currency: asset.currency, native: gross, share: assetShare, estimated: valued.estimated }
      if (valued.latestValuationDate && !asset.depreciation) draft.effectiveDate = valued.latestValuationDate
      components.push(componentFrom(ctx, account, draft))
    }
    if (components.length === 0) return result('unknown')
    return result(components.every((row) => decimal(row.nativeAmount).isZero()) ? 'zero' : 'value', components)
  }

  // Company held at book equity (plan §5.2 Companies, D-0008).
  if (account.companyEntityId) {
    const entityId = account.companyEntityId
    const statements = byId(ctx.data.companyStatements).filter((row) => row.entityId === entityId && row.month <= ctx.month && eligible(row, ctx.at))
    const accountObs = observations.filter((obs) => obs.scope === 'account')
    type Candidate = { id: string; effectiveDate: EffectiveDate; recordedAt: Instant; sourceKind: SourceKind; statement?: CompanyStatement; obs?: Observation }
    const candidates: Candidate[] = [
      ...statements.map((statement) => ({ id: statement.id, effectiveDate: statement.effectiveDate, recordedAt: statement.recordedAt, sourceKind: statement.sourceKind, statement })),
      ...accountObs.map((obs) => ({ id: obs.id, effectiveDate: obs.effectiveDate, recordedAt: obs.recordedAt, sourceKind: obs.sourceKind, obs })),
    ]
    const winner = pickLatest(candidates, tz, precedence)
    if (!winner) return result('unknown')
    let equity: Decimal
    let currency: Currency
    let estimated = false
    const extra: Partial<AccountValuation> = {}
    if (winner.statement) {
      provenance.statementIds.push(winner.statement.id)
      equity = statementEquity(winner.statement, ctx, account.id)
      currency = winner.statement.currency
      if (!winner.statement.complete) {
        estimated = true
        ctx.issues.push({ kind: 'incompleteStatement', accountId: account.id, message: `Statement ${winner.statement.id} is not complete` })
      }
      if (winner.statement.outstandingConditionalContributions !== undefined) {
        extra.outstandingConditionalContributions = decimalString(decimal(winner.statement.outstandingConditionalContributions).times(share))
      }
    } else {
      const obs = winner.obs!
      if (obs.status === 'closed') return result('closed')
      provenance.observationIds.push(obs.id)
      equity = obs.status === 'zero' ? ZERO : decimal(obs.amount ?? '0')
      currency = obs.unit
      estimated = obs.confidence === 'estimated'
    }
    const draft: Draft = {
      key: `equity:${entityId}`, kind: 'companyEquity', currency, native: equity, share,
      effectiveDate: winner.effectiveDate, sourceKind: winner.sourceKind, evidenceId: winner.id, estimated,
    }
    const owned = equity.times(share)
    if (owned.lt(0)) {
      // Negative equity floors at zero; a recorded personal guarantee makes the covered deficit contingent exposure.
      const guarantees = byId(ctx.data.guarantees).filter((row) => row.accountId === account.id && eligible(row, ctx.at)
        && (row.effectiveTo === undefined || ctx.at.effective < effectiveMs(row.effectiveTo, tz)))
      let guaranteed = ZERO
      for (const guarantee of guarantees) {
        provenance.guaranteeIds.push(guarantee.id)
        const fx = fxFor(ctx, guarantee.currency, { accountId: account.id, componentKey: `guarantee:${guarantee.id}` })
        if (!fx) continue
        guaranteed = guaranteed.plus(decimal(guarantee.outstanding).times(fx.rate))
      }
      const fx = fxFor(ctx, currency, { accountId: account.id, componentKey: draft.key })
      const deficit = fx ? owned.neg().times(fx.rate) : ZERO
      const covered = Num.min(deficit, guaranteed)
      ctx.issues.push({ kind: 'negativeEquityFloored', accountId: account.id, message: `Equity ${decimalString(equity)} ${currency} is negative and floored at zero` })
      const component = componentFrom(ctx, account, { ...draft, native: ZERO })
      const floored: ComponentValuation = { ...component, nativeAmount: decimalString(equity) }
      if (guaranteed.gt(0)) extra.contingentExposure = decimalString(covered)
      if (guaranteed.gt(0) && ctx.policy.guaranteedDeficit === 'counted') extra.value = decimalString(covered.neg())
      return result(extra.value ? 'value' : 'zero', [floored], { ...extra, flags: { stale: false, carried: false, incomplete: false, estimated } })
    }
    const component = componentFrom(ctx, account, draft)
    return result(equity.isZero() ? 'zero' : 'value', [component], extra)
  }

  // One scope per account and month (plan §5.2): the valuation mode decides, never both.
  if (mode === 'total') {
    const winner = pickLatest(observations.filter((obs) => obs.scope === 'account'), tz, precedence)
    if (!winner) return result('unknown')
    if (winner.status === 'closed') {
      provenance.observationIds.push(winner.id)
      return result('closed')
    }
    const draft = observationDraft(ctx, account, winner, share, provenance)!
    return result(draft.native.isZero() ? 'zero' : 'value', [componentFrom(ctx, account, draft)])
  }

  const componentObs = observations.filter((obs) => obs.scope !== 'account')
  const { winners, set } = selectComponents(ctx, account, componentObs)
  if (set) provenance.snapshotSetIds.push(set.id)
  if (winners.length === 0 && !set) return result('unknown')
  const components = winners.map((obs) => observationDraft(ctx, account, obs, share, provenance))
    .filter((draft): draft is Draft => draft !== undefined)
    .map((draft) => componentFrom(ctx, account, draft))
  const allZero = components.every((row) => row.included && decimal(row.nativeAmount).isZero())
  if (components.length === 0 && set) {
    // An empty complete set evidences a zero balance on its date.
    const fresh = freshness(ctx, account, set.effectiveDate)
    const valuation = result('zero', [])
    return { ...valuation, flags: { ...valuation.flags, stale: fresh.stale, carried: fresh.carried } }
  }
  return result(allZero ? 'zero' : 'value', components)
}

/** Resolve every account at a month-end (plan §5.2). Pure: same input, same output. */
export function valueMonth(input: CloseInput): MonthValuation {
  const policy = normalizePolicy(input.policy)
  const cutoff = monthEndCutoff(input.month, policy.timezone)
  const at = asOf(input.month, input.inputCutoff, policy.timezone)
  const ctx: Context = {
    month: input.month, data: input.data, policy, at, cutoffDay: dayOfInstant(at.effective, policy.timezone),
    monthStart: `${input.month}-01`, fxCache: new Map(), issues: [], fxIds: new Set(),
  }
  const companyEntities = new Set(input.data.accounts.flatMap((account) => account.companyEntityId ? [account.companyEntityId] : []))
  const excludedHolders = new Set((input.data.entities ?? []).filter((entity) => entity.kind === 'company' && companyEntities.has(entity.id)).map((entity) => entity.id))
  const accounts = byId(input.data.accounts).map((account) => {
    const valuation = valueAccount(account, ctx, excludedHolders)
    if (valuation.state === 'unknown') {
      const issue: Issue = { kind: 'unknownHistory', accountId: account.id, message: 'No evidence on or before the cutoff' }
      ctx.issues.push(issue)
      valuation.issues.push(issue)
    }
    return valuation
  })

  const byClass = Object.fromEntries(assetClasses.map((name) => [name, ZERO])) as Record<AssetClass, Decimal>
  let liabilities = ZERO
  let contingent = ZERO
  let accrued = ZERO
  for (const valuation of accounts) {
    if (valuation.contingentExposure) contingent = contingent.plus(valuation.contingentExposure)
    if (valuation.value === null || (valuation.state !== 'value' && valuation.state !== 'zero')) continue
    if (valuation.type === 'liability') liabilities = liabilities.plus(valuation.value)
    else {
      byClass[valuation.type] = byClass[valuation.type].plus(valuation.value)
      if (valuation.accrued) accrued = accrued.plus(valuation.accrued)
    }
  }

  // Own-account transfers whose other leg books after the cutoff stay counted as cash in transit (plan §5.1 movement).
  const valued = new Map(accounts.filter((row) => row.state === 'value' || row.state === 'zero').map((row) => [row.accountId, row]))
  const inTransit: TransitValuation[] = []
  let transitTotal = ZERO
  for (const transit of transfersInTransit(input.data.movements ?? [], new Set(valued.keys()), at)) {
    const owned = transit.amount.times(valued.get(transit.accountId)!.ownershipShare)
    const row: TransitValuation = {
      transferGroup: transit.id, accountId: transit.accountId, currency: transit.currency,
      amount: decimalString(owned), movementIds: transit.movementIds,
    }
    const fx = fxFor(ctx, transit.currency, { accountId: transit.accountId, componentKey: `transit:${transit.id}` })
    if (fx) {
      row.fxRate = decimalString(fx.rate)
      row.baseValue = decimalString(owned.times(fx.rate))
      transitTotal = transitTotal.plus(row.baseValue)
    }
    inTransit.push(row)
  }
  byClass.cash = byClass.cash.plus(transitTotal)

  const assetsTotal = sum(Object.values(byClass))
  const provenance = emptyProvenance()
  for (const valuation of accounts) mergeProvenance(provenance, valuation.provenance)
  provenance.fxRateIds.push(...ctx.fxIds)
  for (const transit of inTransit) provenance.movementIds.push(...transit.movementIds)
  const fx: MonthValuation['fx'] = {}
  for (const [currency, resolved] of [...ctx.fxCache].sort(([a], [b]) => compareText(a, b))) {
    if (!resolved) continue
    const entry: MonthValuation['fx'][string] = { rate: decimalString(resolved.rate) }
    if (resolved.id) entry.fxRateId = resolved.id
    if (resolved.provider) entry.provider = resolved.provider
    if (resolved.effectiveDate) entry.effectiveDate = resolved.effectiveDate
    fx[currency] = entry
  }
  const issues = dedupeIssues(ctx.issues)
  const counted = accounts.filter((row) => row.state === 'value' || row.state === 'zero')
  const complete = !issues.some((issue) => INCOMPLETE_ISSUES.has(issue.kind))
  return {
    month: input.month, cutoff, inputCutoff: input.inputCutoff, baseCurrency: policy.baseCurrency, timezone: policy.timezone,
    policyVersion: policy.version, accounts, inTransit,
    totals: {
      byClass: Object.fromEntries(assetClasses.map((name) => [name, decimalString(byClass[name])])) as Record<AssetClass, DecimalString>,
      inTransit: decimalString(transitTotal),
      assets: decimalString(assetsTotal), liabilities: decimalString(liabilities),
      netWorth: decimalString(assetsTotal.minus(liabilities)), contingentExposure: decimalString(contingent),
      ...(accrued.isZero() ? {} : { accrued: decimalString(accrued) }),
    },
    fx, complete,
    flags: {
      stale: counted.some((row) => row.flags.stale), carried: counted.some((row) => row.flags.carried),
      estimated: counted.some((row) => row.flags.estimated), incomplete: !complete,
    },
    issues, provenance: finishProvenance(provenance),
  }
}

function dedupeIssues(issues: readonly Issue[]): Issue[] {
  const seen = new Map<string, Issue>()
  for (const issue of issues) {
    const key = JSON.stringify([issue.kind, issue.accountId ?? '', issue.componentKey ?? '', issue.currency ?? '', issue.instrumentId ?? '', issue.message])
    if (!seen.has(key)) seen.set(key, issue)
  }
  return [...seen.values()]
}

/** Accounts values keyed by id, for quick lookups in tests and UIs. */
export function accountValue(valuation: MonthValuation, accountId: string): AccountValuation {
  const account = valuation.accounts.find((row) => row.accountId === accountId)
  if (!account) throw new RangeError(`Unknown account ${accountId}`)
  return account
}
