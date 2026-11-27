/**
 * Overview forecast on the domain engine's deterministic projection (`project`, plan §15.4).
 *
 * The engine applies class returns to opening capital, then dated events, then allocates the
 * monthly surplus (income − spending) by fixed shares. Policies that depend on a single bucket's own
 * state are pre-computed here as dated events, because each of those buckets evolves on its own:
 * - company: retained profit each month, and each April a gross dividend capped at half of equity,
 *   of which the after-tax share lands in cash;
 * - P2P: the monthly wind-down to cash, at most what is left;
 * - debt: the amortisation (at most the balance), taken from the surplus in allocation shares;
 * - planned purchases from the assumption rows (e.g. a motorcycle: cash out, physical in).
 */
import { Num, addMonths, project, type MonthValuation, type ProjectionEvent } from '@watchfloor/domain'
import type { AssetClass } from '../../shared/types/dashboard'
import { DIVIDEND_EQUITY_CAP, DIVIDEND_NET_SHARE, type Assumptions } from './assumptions'
import { CLASS_ORDER, ENGINE_CLASS } from './model'

export interface ForecastStart { month: string; assets: Record<AssetClass, number>; debt: number }
export interface ForecastRow { month: string; t: number; assets: Record<AssetClass, number>; debt: number; net: number }
export interface ForecastInput {
  start: ForecastStart
  horizon: number
  assumptions: Assumptions
  /** Monthly amortisation of the debt and monthly P2P wind-down, from the observed flow window. */
  amortization: number
  p2pWindDown: number
}

const monthlyRate = (annual: number) => Math.pow(1 + annual, 1 / 12) - 1
const r100 = (value: InstanceType<typeof Num>) => value.div(100).toDecimalPlaces(0, Num.ROUND_HALF_UP).times(100).toNumber()

function events(input: ForecastInput): ProjectionEvent[] {
  const { start, horizon, assumptions: a } = input
  const out: ProjectionEvent[] = []
  let company = start.assets.company, p2p = start.assets.p2p, debt = start.debt
  const p2pRate = monthlyRate(a.ret.p2p ?? 0), companyRate = monthlyRate(a.ret.company ?? 0)
  for (let t = 1; t <= horizon; t++) {
    const month = addMonths(start.month, t)
    const deltas: Partial<Record<string, InstanceType<typeof Num>>> = {}
    const add = (key: string, value: number) => { deltas[key] = (deltas[key] ?? new Num(0)).plus(value) }
    company = company * (1 + companyRate) + a.retained
    add('companies', a.retained)
    if (month.endsWith('-04') && a.dividend > 0) {
      const dividend = Math.min(a.dividend, Math.max(0, company) * DIVIDEND_EQUITY_CAP)
      company -= dividend
      add('companies', -dividend)
      add('cash', dividend * DIVIDEND_NET_SHARE)
    }
    p2p *= 1 + p2pRate
    const wind = Math.min(p2p, input.p2pWindDown)
    if (wind > 0) { p2p -= wind; add('p2p', -wind); add('cash', wind) }
    const principal = Math.min(debt, input.amortization)
    if (principal > 0) {
      debt -= principal
      add('liabilities', -principal)
      for (const [key, share] of Object.entries(a.alloc)) add(ENGINE_CLASS[key as AssetClass], -principal * share!)
    }
    for (const planned of a.events.filter(e => e.month === month)) { add('cash', planned.cash); add('physical', planned.physical) }
    out.push({ id: `plan:${month}`, month, label: 'Planned flows', deltas: Object.fromEntries(Object.entries(deltas)
      .map(([key, value]) => [key, value!.toFixed()])) })
  }
  return out
}

/** Baseline, downside and upside paths (nominal), rounded to hundreds per class like the published closes. */
export function forecast(input: ForecastInput): Record<'base' | 'low' | 'high', ForecastRow[]> {
  const { start, horizon, assumptions: a } = input
  const returns = (ret: Partial<Record<AssetClass, number>>) => ({
    cash: String(ret.cash ?? 0), brokerage: String(ret.broker ?? 0), p2p: String(ret.p2p ?? 0), crypto: String(ret.crypto ?? 0),
    companies: String(ret.company ?? 0), physical: new Num(1).minus(a.physDep).pow(12).minus(1).toFixed(), liabilities: '0',
  })
  const allocation = Object.fromEntries(Object.entries(a.alloc).map(([key, share]) => [ENGINE_CLASS[key as AssetClass], String(share)]))
  const opening = {
    month: start.month, complete: true,
    totals: {
      byClass: Object.fromEntries(CLASS_ORDER.map(key => [ENGINE_CLASS[key], String(start.assets[key])])),
      liabilities: String(start.debt),
    },
  } as unknown as MonthValuation
  const result = project({
    start: opening, horizonMonths: horizon,
    assumptions: {
      // Flat nominal income and spending: inflation only deflates, it does not grow the flows here.
      monthlyIncome: String(a.income), monthlySpending: String(a.spend), inflation: '0',
      returns: returns(a.ret), allocation, events: events(input),
    },
    paths: [
      { name: 'low', overrides: { returns: returns({ ...a.ret, ...a.scenarios.low.ret }), monthlySpending: String(a.spend * (1 + a.scenarios.low.spendUp)) } },
      { name: 'high', overrides: { returns: returns({ ...a.ret, ...a.scenarios.high.ret }) } },
    ],
  })
  const rows = (name: string) => result.paths.find(path => path.name === name)!.rows.map((row, index): ForecastRow => {
    const assets = Object.fromEntries(CLASS_ORDER.map(key => [key, r100(new Num(row.nominal.byClass[ENGINE_CLASS[key]]))])) as Record<AssetClass, number>
    const debt = new Num(row.nominal.liabilities).toNumber()
    return { month: row.month, t: index + 1, assets, debt, net: CLASS_ORDER.reduce((sum, key) => sum + assets[key], 0) - debt }
  })
  return { base: rows('baseline'), low: rows('low'), high: rows('high') }
}

/** First month whose net worth in today's money reaches the target, or null. */
export function independence(rows: ForecastRow[], inflation: number, target: number) {
  return rows.find(row => row.net / Math.pow(1 + inflation, row.t / 12) >= target) ?? null
}
