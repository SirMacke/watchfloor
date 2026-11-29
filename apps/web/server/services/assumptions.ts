/**
 * Planning assumptions from the versioned plan, scenario, assumption and goal rows (latest version
 * of each series). Shapes follow the demo seed (`packages/db/src/demo/dataset.ts`, "Planning").
 */
import type { AssetClass } from '../../shared/types/dashboard'
import type { Model, Row } from './model'

export interface PlannedEvent { month: string; cash: number; physical: number; milestone?: string }
export interface Assumptions {
  /** Monthly net salary and planning spending, nominal (today's money). */
  income: number
  spend: number
  /** Shares of the monthly surplus per class; they sum to 1. */
  alloc: Partial<Record<AssetClass, number>>
  /** Annual nominal returns per class. */
  ret: Partial<Record<AssetClass, number>>
  /** Company book profit per month, and the gross dividend taken each April. */
  retained: number
  dividend: number
  /** Monthly depreciation of physical assets. */
  physDep: number
  inflation: number
  /** Financial-independence target in today's money. */
  target: number
  events: PlannedEvent[]
  scenarios: {
    low: { ret: Partial<Record<AssetClass, number>>; spendUp: number }
    high: { ret: Partial<Record<AssetClass, number>> }
    part?: { month: string; factor: number }
  }
}

/** Share of a gross dividend that reaches the owner after tax (flat 20 % on qualified dividends, synthetic). */
export const DIVIDEND_NET_SHARE = 0.8
/** A dividend never takes more than this share of company equity. */
export const DIVIDEND_EQUITY_CAP = 0.5

type Versioned = { seriesId: string; version: number; data: unknown }
function latest<T extends Versioned>(rows: T[]): T[] {
  const best = new Map<string, T>()
  for (const row of rows) if (!best.has(row.seriesId) || best.get(row.seriesId)!.version < row.version) best.set(row.seriesId, row)
  return [...best.values()].sort((a, b) => a.seriesId.localeCompare(b.seriesId))
}
const record = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
const numbers = (value: unknown) => Object.fromEntries(Object.entries(record(value))
  .filter(([, v]) => typeof v === 'number')) as Partial<Record<AssetClass, number>>

const SCENARIO_KEY: Record<string, string> = { Baseline: 'base', Downside: 'low', Upside: 'high' }
/** Scenario key from its series id (`scn_low`) or name. */
const scenarioKey = (row: Row<'scenario'>) => row.seriesId.replace(/^scn_/, '') || SCENARIO_KEY[row.name] || row.name

/**
 * Assumptions for an instance without a stored plan, so Planning works from the first value on. They are plain
 * round figures, shown as editable inputs on the page and never stored: 2% inflation, the surplus saved in
 * proportion to today's cash, brokerage and crypto, and a target of 25 years of spending (the 4% rule).
 */
export function defaultAssumptions(spending: number, assets: Record<AssetClass, string | number>): Assumptions {
  const liquid = (['cash', 'broker', 'crypto'] as const).map(key => [key, Math.max(0, Number(assets[key]))] as const)
  const total = liquid.reduce((sum, [, value]) => sum + value, 0)
  return {
    income: 0, spend: spending,
    alloc: total > 0 ? Object.fromEntries(liquid.filter(([, value]) => value > 0).map(([key, value]) => [key, value / total])) : { cash: 1 },
    ret: { cash: 0.02, broker: 0.06, company: 0.02, p2p: 0.05, crypto: 0.02 },
    retained: 0, dividend: 0, physDep: 1 - 0.9 ** (1 / 12), inflation: 0.02, target: spending * 12 * 25, events: [],
    scenarios: { low: { ret: { broker: 0.03 }, spendUp: 0.1 }, high: { ret: { broker: 0.085 } } },
  }
}

export function loadAssumptions(model: Model): Assumptions | null {
  const plan = latest(model.rows.plan)[0]
  if (!plan) return null
  const planData = record(plan.data)
  const scenarios = latest(model.rows.scenario).filter(s => s.planId === plan.id || latest(model.rows.plan).some(p => p.id === s.planId))
  const byKey = new Map(scenarios.map(s => [scenarioKey(s), s]))
  const base = byKey.get('base') ?? scenarios[0]
  if (!base) return null
  const assumptionOf = (scenario?: Row<'scenario'>) => scenario
    ? record(latest(model.rows.assumption).find(a => a.scenarioId === scenario.id)?.data) : {}
  const a = assumptionOf(base)
  const goal = record(latest(model.rows.goal).find(g => g.planId === plan.id)?.data)
  const fiSpend = Number(planData.fiSpend ?? 0), fiMultiple = Number(planData.fiMultiple ?? 25)
  const low = record(byKey.get('low')?.data), high = record(byKey.get('high')?.data), part = record(byKey.get('part')?.data)
  const incomeFrom = record(part.incomeFrom)
  const baseRet = numbers(a.ret)
  return {
    income: Number(a.income ?? 0), spend: Number(a.spend ?? 0), alloc: numbers(a.alloc), ret: baseRet,
    retained: Number(a.retained ?? 0), dividend: Number(a.dividend ?? 0), physDep: Number(a.physDep ?? 0),
    inflation: Number(planData.inflation ?? 0.02),
    target: Number(goal.target ?? fiSpend * 12 * fiMultiple),
    events: (Array.isArray(a.events) ? a.events : []).map(record).map(e => ({
      month: String(e.month), cash: Number(e.cash ?? 0), physical: Number(e.physical ?? 0),
      ...(e.milestone ? { milestone: String(e.milestone) } : {}),
    })),
    scenarios: {
      low: { ret: { ...numbers(low.ret) }, spendUp: Number(low.spendUp ?? 0) },
      high: { ret: { ...numbers(high.ret) } },
      ...(incomeFrom.month ? { part: { month: String(incomeFrom.month), factor: Number(incomeFrom.factor ?? 1) } } : {}),
    },
  }
}
