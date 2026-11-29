import type Decimal from 'decimal.js'
import { byId, compareText, decimal, decimalString, Num, sum, ZERO } from './math'
import { isRecorded, movementFx, movementLines } from './movements'
import { normalizePolicy } from './policy'
import { effectiveDay, instantMs, lastDayOfMonth, monthOf, monthRange } from './time'
import { spendingCategories } from './types'
import type { Account, DecimalString, FxRate, Instant, Month, Movement, ReportingPolicy, SpendingCategory } from './types'

/** Account-months whose movements are known to be complete (plan §15.1 coverage_interval). */
export interface CoverageInterval {
  accountId: string
  from: Month
  to: Month
}

export interface CashFlowInput {
  movements: readonly Movement[]
  from: Month
  to: Month
  /**
   * Accounts in the reporting boundary; defaults the coverage requirement to its cash accounts. An account's
   * lifecycle limits the requirement to the months it was open (D-0027).
   */
  accounts?: readonly Account[]
  fxRates?: readonly FxRate[]
  policy?: ReportingPolicy
  /** Explicit, so a missing feed is never read as low spending. */
  coverage: readonly CoverageInterval[] | 'assumeComplete'
  requiredAccountIds?: readonly string[]
  /** Dividends are excluded from income by default (D-0016). */
  includeDividends?: boolean
  inputCutoff?: Instant
}

export type Suppression = 'nonpositiveIncome' | 'inadequateCoverage' | 'missingFx'

export interface CashFlowMonth {
  month: Month
  /** Take-home income: salary (own-company salary included, D-0016), interest received, other income. */
  income: DecimalString
  /** Signed tax lines (payments negative, refunds positive). */
  taxes: DecimalString
  disposableIncome: DecimalString
  /** Spending, fees and interest paid, net of refunds. */
  consumption: DecimalString
  byCategory: Record<SpendingCategory, DecimalString>
  savings: DecimalString
  /** (disposable income − consumption) / disposable income; null when suppressed. */
  savingsRate: DecimalString | null
  suppressed: Suppression[]
  /** Shown separately: principal repaid reduces cash available for investment but is saving. */
  debtPrincipal: DecimalString
  /** Excluded from income unless includeDividends. */
  dividends: DecimalString
  /** Repayment of conditional shareholder contributions: a return of capital, never income (D-0016). */
  contributionRepayments: DecimalString
  /** Accounts whose coverage the month needs: the required accounts that were open in it, sorted. */
  requiredCoverage: string[]
  missingCoverage: string[]
  movementIds: string[]
}

function coveredMonths(coverage: readonly CoverageInterval[]) {
  return (accountId: string, month: Month) => coverage.some((row) => row.accountId === accountId && row.from <= month && month <= row.to)
}

/** True when the account's lifecycle has it open on some day of the month (no lifecycle: always). */
function openIn(account: Account | undefined, month: Month) {
  const events = account?.lifecycle ?? []
  const opened = events.filter((e) => e.kind === 'opened').map((e) => e.effectiveDate.slice(0, 10)).sort()[0]
  const closed = events.filter((e) => e.kind === 'closed').map((e) => e.effectiveDate.slice(0, 10)).sort().at(-1)
  if (opened && opened > lastDayOfMonth(month)) return false
  return !(closed && (!opened || closed >= opened) && closed < `${month}-01`)
}

/** Monthly income, consumption, savings and savings rate (plan §15.1). Transfers and reallocations are excluded. */
export function cashFlow(input: CashFlowInput): CashFlowMonth[] {
  const policy = normalizePolicy(input.policy)
  const recorded = input.inputCutoff ? instantMs(input.inputCutoff) : Infinity
  const at = { effective: Infinity, recorded, timezone: policy.timezone }
  const movements = byId(input.movements).filter((row) => isRecorded(row, at))
  const movementById = new Map(input.movements.map((row) => [row.id, row]))
  const required = input.requiredAccountIds
    ?? (input.accounts ? input.accounts.filter((row) => row.type === 'cash').map((row) => row.id) : [...new Set(movements.map((row) => row.accountId))])
  const isCovered = input.coverage === 'assumeComplete' ? () => true : coveredMonths(input.coverage)
  const accountById = new Map((input.accounts ?? []).map((row) => [row.id, row]))
  const months = monthRange(input.from, input.to)
  const buckets = new Map(months.map((month) => [month, {
    income: ZERO, taxes: ZERO, consumption: ZERO, debtPrincipal: ZERO, dividends: ZERO, contributionRepayments: ZERO,
    byCategory: Object.fromEntries(spendingCategories.map((name) => [name, ZERO])) as Record<SpendingCategory, Decimal>,
    missingFx: false, movementIds: new Set<string>(),
  }]))
  for (const movement of movements) {
    const bucket = buckets.get(monthOf(movement.effectiveDate, policy.timezone))
    if (!bucket) continue
    const lines = movementLines(movement).filter((line) => !['transfer', 'investmentReallocation', 'revaluation'].includes(line.flowType))
    if (lines.length === 0) continue
    const fx = movementFx(movement, input.fxRates ?? [], policy, recorded)
    if (!fx) { bucket.missingFx = true; continue }
    bucket.movementIds.add(movement.id)
    for (const line of lines) {
      const amount = line.amount.times(fx.rate)
      const consume = (category: SpendingCategory) => {
        bucket.consumption = bucket.consumption.minus(amount)
        bucket.byCategory[category] = bucket.byCategory[category].minus(amount)
      }
      switch (line.flowType) {
        case 'income': bucket.income = bucket.income.plus(amount); break
        case 'interest': if (amount.gt(0)) bucket.income = bucket.income.plus(amount); else consume(line.category); break
        case 'dividend':
          bucket.dividends = bucket.dividends.plus(amount)
          if (input.includeDividends) bucket.income = bucket.income.plus(amount)
          break
        case 'contributionRepayment': bucket.contributionRepayments = bucket.contributionRepayments.plus(amount); break
        case 'tax': bucket.taxes = bucket.taxes.plus(amount); break
        case 'debtPrincipal': bucket.debtPrincipal = bucket.debtPrincipal.minus(amount); break
        case 'refund': {
          // A refund offsets the category of what it refunds.
          const original = movement.refundOf ? movementById.get(movement.refundOf) : undefined
          consume(original ? (original.splits?.[0]?.category ?? original.category ?? line.category) : line.category)
          break
        }
        default: consume(line.category)
      }
    }
  }
  return months.map((month) => {
    const bucket = buckets.get(month)!
    const disposable = bucket.income.plus(bucket.taxes)
    const savings = disposable.minus(bucket.consumption)
    const requiredCoverage = required.filter((accountId) => openIn(accountById.get(accountId), month)).sort(compareText)
    const missingCoverage = requiredCoverage.filter((accountId) => !isCovered(accountId, month))
    const suppressed: Suppression[] = []
    if (disposable.lte(0)) suppressed.push('nonpositiveIncome')
    if (missingCoverage.length > 0) suppressed.push('inadequateCoverage')
    if (bucket.missingFx) suppressed.push('missingFx')
    return {
      month, income: decimalString(bucket.income), taxes: decimalString(bucket.taxes),
      disposableIncome: decimalString(disposable), consumption: decimalString(bucket.consumption),
      byCategory: Object.fromEntries(spendingCategories.map((name) => [name, decimalString(bucket.byCategory[name])])) as Record<SpendingCategory, DecimalString>,
      savings: decimalString(savings),
      savingsRate: suppressed.length ? null : decimalString(savings.div(disposable)),
      suppressed, debtPrincipal: decimalString(bucket.debtPrincipal), dividends: decimalString(bucket.dividends),
      contributionRepayments: decimalString(bucket.contributionRepayments), requiredCoverage, missingCoverage,
      movementIds: [...bucket.movementIds].sort(compareText),
    }
  })
}

/** Projection baseline from the last `window` unsuppressed months (§15.4): median income, mean consumption. */
export function cashFlowBaseline(months: readonly CashFlowMonth[], window = 12) {
  const usable = months.filter((row) => row.savingsRate !== null).slice(-window)
  if (usable.length === 0) return undefined
  const incomes = usable.map((row) => decimal(row.disposableIncome)).sort((a, b) => a.comparedTo(b))
  const middle = Math.floor(incomes.length / 2)
  const median = incomes.length % 2 ? incomes[middle]! : incomes[middle - 1]!.plus(incomes[middle]!).div(2)
  const spending = sum(usable.map((row) => decimal(row.consumption))).div(usable.length)
  return { monthlyIncome: decimalString(median), monthlySpending: decimalString(spending), months: usable.map((row) => row.month) }
}

export interface TagCostInput {
  movements: readonly Movement[]
  tag: string
  from?: Month
  to: Month
  fxRates?: readonly FxRate[]
  policy?: ReportingPolicy
  /** Flow types that count as cost; default spending, refunds and fees. */
  flowTypes?: readonly Movement['flowType'][]
}

export interface TagCostSeries {
  tag: string
  firstDate?: string
  total: DecimalString
  /** From the first tagged month (or `from`) to `to`: monthly cost and cumulative cost (D-0019). */
  series: { month: Month; cost: DecimalString; cumulative: DecimalString }[]
  movementIds: string[]
  missingFx: string[]
}

/** Cumulative cost of a spending tag from its first purchase onward (D-0019). Adds nothing to net worth. */
export function tagCostSeries(input: TagCostInput): TagCostSeries {
  const policy = normalizePolicy(input.policy)
  const flowTypes = new Set(input.flowTypes ?? ['spending', 'refund', 'fee'])
  const monthly = new Map<Month, Decimal>()
  const movementIds: string[] = []
  const missingFx: string[] = []
  let firstDate: string | undefined
  for (const movement of byId(input.movements)) {
    const lines = movementLines(movement).filter((line) => line.tags.includes(input.tag) && flowTypes.has(line.flowType))
    if (lines.length === 0) continue
    const month = monthOf(movement.effectiveDate, policy.timezone)
    if (month > input.to) continue
    const fx = movementFx(movement, input.fxRates ?? [], policy, Infinity)
    if (!fx) { missingFx.push(movement.id); continue }
    movementIds.push(movement.id)
    const day = effectiveDay(movement.effectiveDate, policy.timezone)
    if (!firstDate || day < firstDate) firstDate = day
    monthly.set(month, (monthly.get(month) ?? ZERO).minus(sum(lines.map((line) => line.amount)).times(fx.rate)))
  }
  const start = input.from ?? (firstDate ? firstDate.slice(0, 7) : undefined)
  let cumulative = ZERO
  const series = start ? monthRange(start, input.to).map((month) => {
    const cost = monthly.get(month) ?? ZERO
    cumulative = cumulative.plus(cost)
    return { month, cost: decimalString(cost), cumulative: decimalString(cumulative) }
  }) : []
  const result: TagCostSeries = { tag: input.tag, total: decimalString(sum(monthly.values())), series, movementIds, missingFx }
  if (firstDate) result.firstDate = firstDate
  return result
}

/** Net worth as it would be without the tagged spending: net worth + cumulative cost (the hatched chart segment). */
export function withoutTagSpending(netWorth: readonly { month: Month; netWorth: DecimalString }[], tagSeries: TagCostSeries) {
  const cumulative = new Map(tagSeries.series.map((row) => [row.month, row.cumulative]))
  let last = ZERO
  return netWorth.map((row) => {
    const value = cumulative.get(row.month)
    if (value !== undefined) last = decimal(value)
    else if (tagSeries.series[0] && row.month < tagSeries.series[0].month) last = ZERO
    return { month: row.month, netWorth: row.netWorth, withoutTag: decimalString(new Num(row.netWorth).plus(last)) }
  })
}
