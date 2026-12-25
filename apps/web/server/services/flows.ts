/**
 * Cash flow (plan §15.1), spending tags and milestones (§15.5, D-0019) on the domain engine.
 */
import { Num, cashFlow, isSalaryText, monthRange, movementFx, tagCostSeries, type CashFlowMonth, type CoverageInterval } from '@watchfloor/domain'
import type { Milestone, SpendingTag } from '../../shared/types/dashboard'
import { loadAssumptions } from './assumptions'
import { amount, closedMonths, type Model } from './model'

export interface FlowMonthInfo {
  month: string
  engine: CashFlowMonth
  /** Disposable income: income plus signed tax lines (a refund counts). */
  income: InstanceType<typeof Num>
  /**
   * Null when nothing about the month's spending is known: no cash account open in it has a complete
   * statement, or an amount has no FX rate. Never shown as low spending.
   */
  spending: InstanceType<typeof Num> | null
  /**
   * Cash accounts open in the month and those with a complete statement for it (`coverage_interval`). When
   * some but not all are covered, `spending` is partial (D-0027): what the imported rows add up to.
   */
  coverage: { required: string[]; missing: string[] }
  /** True when `spending` is shown but some open cash account has no complete statement for the month. */
  partial: boolean
  salary: InstanceType<typeof Num>
  other: InstanceType<typeof Num>
  otherLabel?: string
  amortization: InstanceType<typeof Num>
  /** False for a month that is not closed yet: its figures are provisional and can still change. */
  closed: boolean
}

export interface FlowSummary {
  months: FlowMonthInfo[]
  /** The averaging window: the last twelve months, closed or not. */
  window: FlowMonthInfo[]
  /** Months of the window that are not closed yet. */
  open: number
  /** Months of the window whose spending is partial, and those without any (`spending: null`). */
  partial: number
  unknown: number
  income: InstanceType<typeof Num>
  spending: InstanceType<typeof Num>
  saved: InstanceType<typeof Num>
  rate: number
  salaryShare: number
  amortization: InstanceType<typeof Num>
  /** Average monthly net withdrawal from P2P accounts in the window (wind-down). */
  p2pWindDown: InstanceType<typeof Num>
  categories: { label: string; monthly: InstanceType<typeof Num> }[]
}

const cache = new WeakMap<Model, FlowSummary>()
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const mean = (values: InstanceType<typeof Num>[]) => values.length
  ? values.reduce((sum, value) => sum.plus(value), new Num(0)).div(values.length) : new Num(0)

/**
 * The months cash flow covers, oldest first: from the first close or the first transaction on a cash
 * account (whichever is earlier) to the last finished month. A month that is not closed yet is included
 * as provisional, so the page works before the first close. The month in progress is left out (half a
 * month would read as low income and low spending) unless it is closed or the only month there is.
 */
export function flowMonths(model: Model, cashIds: Set<string>): string[] {
  const closed = closedMonths(model)
  const moved = [...model.movementRows.values()].filter(m => cashIds.has(m.accountId)).map(m => m.effectiveDate.slice(0, 7))
    .filter(month => month <= model.currentMonth).sort()[0]
  const from = [closed[0], moved].filter((month): month is string => Boolean(month)).sort()[0]
  if (!from) return []
  const finished = model.months.filter(month => month < model.currentMonth).at(-1)
  const to = [closed.at(-1), finished].filter((month): month is string => Boolean(month)).sort().at(-1)
  return monthRange(from, to && to >= from ? to : model.currentMonth)
}

/**
 * Monthly flows for every month of `flowMonths`. The boundary is the personal cash accounts. A month is
 * complete when every cash account open in it, savings-only accounts aside (D-0032), has a complete statement for it (`coverage_interval`,
 * complete intervals only); partial when only some have, and then its spending is what the imported rows
 * add up to, marked partial (D-0027); unknown (`spending: null`) when none has. So a missing feed is never
 * read as low spending without saying so.
 */
export function flowSummary(model: Model): FlowSummary {
  const cached = cache.get(model)
  if (cached) return cached
  const cashIds = new Set(model.accounts.filter(a => a.cls === 'cash').map(a => a.row.id))
  // A savings-only account never pays for anything: its rows still count, but no month waits for its statement (D-0032).
  const required = model.accounts.filter(a => a.cls === 'cash' && !a.row.savingsOnly).map(a => a.row.id)
  const range = flowMonths(model, cashIds)
  const coverage: CoverageInterval[] = model.rows.coverageInterval.filter(c => c.complete && cashIds.has(c.accountId))
    .map(c => ({ accountId: c.accountId, from: c.from.slice(0, 7), to: c.to.slice(0, 7) }))
  const engine = range.length ? cashFlow({
    movements: model.movements.filter(m => cashIds.has(m.accountId)), from: range[0]!, to: range.at(-1)!,
    accounts: model.data.accounts.filter(a => cashIds.has(a.id)), fxRates: model.data.fxRates, policy: model.reportingPolicy,
    coverage, requiredAccountIds: required,
  }) : []
  // Cash movement rows by month, in row order: one pass instead of a scan of every movement per month.
  const byMonth = new Map<string, (typeof model.movementRows extends Map<string, infer R> ? R : never)[]>()
  for (const m of model.movementRows.values()) {
    if (!cashIds.has(m.accountId)) continue
    const month = m.effectiveDate.slice(0, 7)
    const list = byMonth.get(month)
    if (list) list.push(m)
    else byMonth.set(month, [m])
  }
  const rowsIn = (month: string) => byMonth.get(month) ?? []
  // A row's amount in the base currency, at the rate the engine converts it with. Null without a rate: the engine
  // then leaves the row out of the month's income, so salary and the figures below leave it out as well.
  const engineRows = new Map(model.movements.map(m => [m.id, m]))
  const inBase = (row: { id: string; amount: string }) => {
    const movement = engineRows.get(row.id)
    const fx = movement && movementFx(movement, model.data.fxRates ?? [], model.policy, Infinity)
    return fx ? new Num(row.amount).times(fx.rate) : null
  }
  const months = engine.map((row): FlowMonthInfo => {
    const income = new Num(row.disposableIncome)
    const lines = rowsIn(row.month)
    const salary = lines.filter(m => m.flowType === 'income' && isSalaryText(m.description))
      .reduce((sum, m) => sum.plus(inBase(m) ?? 0), new Num(0))
    const other = income.minus(salary)
    const largestOther = lines.filter(m => (m.flowType === 'income' && !isSalaryText(m.description)) || (m.flowType === 'tax' && Number(m.amount) > 0))
      .sort((a, b) => (inBase(b) ?? new Num(0)).comparedTo(inBase(a) ?? new Num(0)))[0]
    const covered = row.requiredCoverage.length - row.missingCoverage.length
    const known = !row.suppressed.includes('missingFx') && (row.missingCoverage.length === 0 || covered > 0)
    return {
      month: row.month, engine: row, income, spending: known ? new Num(row.consumption) : null, salary, other,
      coverage: { required: row.requiredCoverage, missing: row.missingCoverage }, partial: known && row.missingCoverage.length > 0,
      otherLabel: other.isZero() || !largestOther ? undefined : largestOther.flowType === 'tax' ? 'Tax refund' : largestOther.description,
      amortization: new Num(row.debtPrincipal), closed: model.closes.has(row.month),
    }
  })
  const window = months.slice(-12)
  const usable = window.filter(m => m.spending !== null)
  const income = mean(window.map(m => m.income)), spending = mean(usable.map(m => m.spending!))
  const p2pIds = new Set(model.accounts.filter(a => a.cls === 'p2p').map(a => a.row.id))
  const windowMonths = new Set(window.map(m => m.month))
  const p2pOut = [...model.movementRows.values()].filter(m => p2pIds.has(m.accountId) && m.flowType === 'transfer'
    && windowMonths.has(m.effectiveDate.slice(0, 7))).reduce((sum, m) => sum.minus(inBase(m) ?? 0), new Num(0))
  const totalIncome = window.reduce((sum, m) => sum.plus(m.income), new Num(0))
  const categories = Object.keys(usable[0]?.engine.byCategory ?? {}).map(key => ({
    label: capital(key), monthly: mean(usable.map(m => new Num(m.engine.byCategory[key as keyof CashFlowMonth['byCategory']]))),
  })).filter(c => !c.monthly.isZero()).sort((a, b) => b.monthly.comparedTo(a.monthly))
  const summary: FlowSummary = {
    months, window, open: window.filter(m => !m.closed).length, partial: window.filter(m => m.partial).length,
    unknown: window.filter(m => m.spending === null).length, income, spending, saved: income.minus(spending),
    rate: income.isZero() ? 0 : income.minus(spending).div(income).toNumber(),
    salaryShare: totalIncome.isZero() ? 0 : window.reduce((sum, m) => sum.plus(m.salary), new Num(0)).div(totalIncome).toNumber(),
    amortization: mean(window.map(m => m.amortization)),
    p2pWindDown: window.length ? p2pOut.div(window.length) : new Num(0),
    categories,
  }
  cache.set(model, summary)
  return summary
}

/** URL-safe tag id from its name ("Holiday 2025" → "holiday-2025"). */
export const tagSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** Spending tags with their cost per month (`tagCostSeries`), plus planned purchases linked through a milestone. */
export function spendingTags(model: Model, includePlanned: boolean): SpendingTag[] {
  const assumptions = loadAssumptions(model)
  const to = model.currentMonth
  const tags = model.rows.tag.map((tag) => {
    // Only movements carrying the tag (on the movement or a split) can add to its cost.
    const movements = model.movements.filter(m => m.tags?.includes(tag.id) || m.splits?.some(s => s.tags?.includes(tag.id)))
    const series = tagCostSeries({ movements, tag: tag.id, to, fxRates: model.data.fxRates, policy: model.reportingPolicy })
    const tagged = series.movementIds.map(id => model.movementRows.get(id)!).filter(Boolean)
    const counts = new Map<string, number>()
    for (const row of tagged) if (row.category) counts.set(row.category, (counts.get(row.category) ?? 0) + 1)
    const category = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? 'other'
    const entries: SpendingTag['entries'] = series.series.filter(point => !new Num(point.cost).isZero()).map(point => ({
      month: point.month,
      label: tagged.filter(row => row.effectiveDate.startsWith(point.month)).map(row => row.description).join(' & ') || tag.name,
      amount: amount(point.cost),
    }))
    if (includePlanned) {
      for (const milestone of model.rows.milestone.filter(m => m.planned && m.tagId === tag.id)) {
        const event = assumptions?.events.find(e => e.milestone === milestone.id)
        if (event && event.cash < 0) entries.push({ month: milestone.date.slice(0, 7), label: milestone.label, amount: amount(-event.cash), planned: true })
      }
    }
    return { id: tagSlug(tag.name), label: tag.name, category: capital(category), entries }
  }).filter(tag => tag.entries.length)
  return tags.sort((a, b) => (b.entries[0]?.month ?? '').localeCompare(a.entries[0]?.month ?? '') || a.label.localeCompare(b.label))
}

export function milestones(model: Model): Milestone[] {
  const tags = new Map(model.rows.tag.map(tag => [tag.id, tagSlug(tag.name)]))
  return [...model.rows.milestone].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)).map(row => ({
    month: row.date.slice(0, 7), label: row.label,
    ...(row.planned ? { planned: true } : {}),
    ...(row.tagId && !row.planned && tags.has(row.tagId) ? { tagId: tags.get(row.tagId) } : {}),
  }))
}
