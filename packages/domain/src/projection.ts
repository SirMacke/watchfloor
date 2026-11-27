import type Decimal from 'decimal.js'
import { contentHash } from './hash'
import { decimal, decimalString, Num, ONE, sum, ZERO } from './math'
import { addMonths } from './time'
import { assetClasses } from './types'
import type { AssetClass, DecimalString, Month } from './types'
import type { MonthValuation } from './valuation'
import type { CloseRevision } from './revision'

export type ProjectionBucket = AssetClass | 'liabilities'

/** A dated change, e.g. repaying a conditional contribution: { companies: '-200000', cash: '200000' } (D-0016). */
export interface ProjectionEvent {
  id: string
  month: Month
  label: string
  /** Signed changes; for `liabilities` a positive delta increases debt. */
  deltas: Partial<Record<ProjectionBucket, DecimalString>>
  /** Amounts in today's money, inflated to the event month; default nominal. */
  real?: boolean
}

export interface ProjectionAssumptions {
  /** Monthly disposable income in today's money. */
  monthlyIncome: DecimalString
  /** Monthly consumption in today's money. */
  monthlySpending: DecimalString
  /** Annual; default 0.02 (Riksbank target). */
  inflation?: DecimalString
  /** Annual real pay growth; default 0 (flat real). */
  salaryGrowthReal?: DecimalString
  /** Annual nominal return per bucket; for liabilities the interest rate. Defaults in DEFAULT_RETURNS. */
  returns?: Partial<Record<ProjectionBucket, DecimalString>>
  /** Shares of a positive surplus per class, summing to 1; default all to cash. A deficit draws on cash. */
  allocation?: Partial<Record<AssetClass, DecimalString>>
  /** Monthly principal paid from cash, nominal. */
  liabilityPayment?: DecimalString
  events?: readonly ProjectionEvent[]
}

export interface ProjectionPath {
  name: string
  overrides?: Partial<ProjectionAssumptions>
  /** Added to the annual return of `shiftClasses` (default brokerage and crypto). */
  returnShift?: DecimalString
  shiftClasses?: readonly AssetClass[]
}

export interface ProjectionInput {
  start: MonthValuation | CloseRevision
  horizonMonths: number
  assumptions: ProjectionAssumptions
  /** Named downside/upside paths; default ±2 percentage points on brokerage and crypto. No probabilities. */
  paths?: readonly ProjectionPath[]
}

/** Labelled presets (§15.4): Pensions Agency 6.5% for equities; flat carry elsewhere unless edited. */
export const DEFAULT_RETURNS: Record<ProjectionBucket, DecimalString> = {
  cash: '0', brokerage: '0.065', companies: '0', p2p: '0', physical: '0', crypto: '0', liabilities: '0',
}

export const DEFAULT_PATHS: readonly ProjectionPath[] = [
  { name: 'downside', returnShift: '-0.02' },
  { name: 'upside', returnShift: '0.02' },
]

export interface Balances {
  byClass: Record<AssetClass, DecimalString>
  liabilities: DecimalString
  netWorth: DecimalString
}

export interface ProjectionRow {
  month: Month
  /** Cumulative inflation factor since the start month. */
  priceIndex: DecimalString
  nominal: Balances
  /** Today's money: nominal ÷ priceIndex. */
  real: Balances
  income: DecimalString
  spending: DecimalString
  surplus: DecimalString
  eventIds: string[]
}

export interface ProjectionResult {
  startMonth: Month
  closeRevisionId?: string
  /** False when the start close was incomplete; the plan starts from the last complete close. */
  startComplete: boolean
  /** Hash of the start, horizon and assumptions, so a run is reproducible. */
  runHash: string
  paths: { name: string; rows: ProjectionRow[] }[]
}

const monthly = (annual: Decimal) => ONE.plus(annual).pow(new Num(1).div(12)).minus(1)

function balances(state: Record<ProjectionBucket, Decimal>, divisor: Decimal): Balances {
  const byClass = Object.fromEntries(assetClasses.map((name) => [name, decimalString(state[name].div(divisor))])) as Record<AssetClass, DecimalString>
  const assets = sum(assetClasses.map((name) => state[name]))
  return {
    byClass, liabilities: decimalString(state.liabilities.div(divisor)),
    netWorth: decimalString(assets.minus(state.liabilities).div(divisor)),
  }
}

function runPath(startMonth: Month, start: MonthValuation, horizon: number, assumptions: ProjectionAssumptions, path?: ProjectionPath) {
  const merged: ProjectionAssumptions = { ...assumptions, ...path?.overrides }
  const inflation = decimal(merged.inflation ?? '0.02')
  const growth = decimal(merged.salaryGrowthReal ?? '0')
  const shift = decimal(path?.returnShift ?? '0')
  const shifted = new Set(path?.shiftClasses ?? ['brokerage', 'crypto'])
  const rates = Object.fromEntries((['liabilities', ...assetClasses] as ProjectionBucket[]).map((bucket) => {
    const annual = decimal(merged.returns?.[bucket] ?? DEFAULT_RETURNS[bucket]).plus(bucket !== 'liabilities' && shifted.has(bucket) ? shift : ZERO)
    if (annual.lte(-1)) throw new RangeError(`Return for ${bucket} must exceed -100%`)
    return [bucket, monthly(annual)]
  })) as Record<ProjectionBucket, Decimal>
  const allocation = Object.fromEntries(assetClasses.map((name) => [name, decimal(merged.allocation?.[name] ?? (merged.allocation ? '0' : name === 'cash' ? '1' : '0'))])) as Record<AssetClass, Decimal>
  if (!sum(Object.values(allocation)).eq(1)) throw new RangeError('Allocation shares must sum to 1')
  const state = Object.fromEntries(assetClasses.map((name) => [name, decimal(start.totals.byClass[name])])) as Record<ProjectionBucket, Decimal>
  state.liabilities = decimal(start.totals.liabilities)
  const income0 = decimal(merged.monthlyIncome)
  const spending0 = decimal(merged.monthlySpending)
  const payment = decimal(merged.liabilityPayment ?? '0')
  const rows: ProjectionRow[] = []
  for (let t = 1; t <= horizon; t++) {
    const month = addMonths(startMonth, t)
    const years = new Num(t).div(12)
    const index = ONE.plus(inflation).pow(years)
    // Returns apply to opening capital; flows and events book during the month; the surplus is invested at month end.
    for (const bucket of Object.keys(state) as ProjectionBucket[]) state[bucket] = state[bucket].times(ONE.plus(rates[bucket]))
    const income = income0.times(index).times(ONE.plus(growth).pow(years))
    const spending = spending0.times(index)
    const eventIds: string[] = []
    for (const event of merged.events ?? []) {
      if (event.month !== month) continue
      eventIds.push(event.id)
      for (const [bucket, delta] of Object.entries(event.deltas) as [ProjectionBucket, DecimalString][]) {
        state[bucket] = state[bucket].plus(decimal(delta).times(event.real ? index : ONE))
      }
    }
    const paid = Num.min(payment, Num.max(state.liabilities, ZERO))
    state.liabilities = state.liabilities.minus(paid)
    state.cash = state.cash.minus(paid)
    const surplus = income.minus(spending)
    if (surplus.gte(0)) for (const name of assetClasses) state[name] = state[name].plus(surplus.times(allocation[name]))
    else state.cash = state.cash.plus(surplus)
    rows.push({
      month, priceIndex: decimalString(index), nominal: balances(state, ONE), real: balances(state, index),
      income: decimalString(income), spending: decimalString(spending), surplus: decimalString(surplus), eventIds: eventIds.sort(),
    })
  }
  return rows
}

/** Deterministic monthly projection from a close (plan §15.4): a baseline plus named downside/upside paths. */
export function project(input: ProjectionInput): ProjectionResult {
  if (!Number.isInteger(input.horizonMonths) || input.horizonMonths < 1) throw new RangeError('Horizon must be a positive whole number of months')
  const revision = 'results' in input.start ? input.start : undefined
  const start: MonthValuation = revision ? revision.results : (input.start as MonthValuation)
  const paths = input.paths ?? DEFAULT_PATHS
  const runHash = contentHash({
    start: revision ? { revision: revision.id, hash: revision.contentHash } : { month: start.month, totals: start.totals },
    horizonMonths: input.horizonMonths, assumptions: input.assumptions, paths,
  })
  const result: ProjectionResult = {
    startMonth: start.month, startComplete: start.complete, runHash,
    paths: [
      { name: 'baseline', rows: runPath(start.month, start, input.horizonMonths, input.assumptions) },
      ...paths.map((path) => ({ name: path.name, rows: runPath(start.month, start, input.horizonMonths, input.assumptions, path) })),
    ],
  }
  if (revision) result.closeRevisionId = revision.id
  return result
}
