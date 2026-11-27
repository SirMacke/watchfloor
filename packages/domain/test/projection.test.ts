import { describe, expect, it } from 'vitest'
import { Num as Decimal } from '../src/index'
import { closeMonth, project, valueMonth } from '../src/index'
import type { ValuationData } from '../src/index'
import { account, total } from './helpers'

const data: ValuationData = {
  accounts: [account('bank', 'cash'), account('isk', 'brokerage'), account('co', 'companies', { companyEntityId: 'co-demo' }), account('loan', 'liability')],
  observations: [
    total('bank', '2026-06-30', '100000'), total('isk', '2026-06-30', '500000'),
    total('co', '2026-06-30', '300000'), total('loan', '2026-06-30', '50000'),
  ],
}
const start = valueMonth({ month: '2026-06', inputCutoff: '2026-07-05T00:00:00Z', data })

describe('projection (plan §15.4)', () => {
  it('real values reconcile with nominal through the price index', () => {
    const result = project({
      start, horizonMonths: 120,
      assumptions: { monthlyIncome: '30000', monthlySpending: '20000', inflation: '0.02', salaryGrowthReal: '0.01', allocation: { brokerage: '0.8', cash: '0.2' } },
    })
    const baseline = result.paths.find((row) => row.name === 'baseline')!.rows
    expect(baseline).toHaveLength(120)
    expect(baseline[0]!.month).toBe('2026-07')
    expect(baseline.at(-1)!.month).toBe('2036-06')
    expect(new Decimal(baseline[11]!.priceIndex).toSignificantDigits(30).eq('1.02')).toBe(true)
    for (const row of baseline) {
      const rebuilt = new Decimal(row.real.netWorth).times(row.priceIndex)
      expect(rebuilt.minus(row.nominal.netWorth).abs().lt('1e-30')).toBe(true)
    }
  })

  it('with zero inflation real equals nominal; when returns equal inflation and the surplus is zero, real wealth is flat', () => {
    const flat = project({ start, horizonMonths: 24, paths: [], assumptions: { monthlyIncome: '1000', monthlySpending: '1000', inflation: '0' } })
    for (const row of flat.paths[0]!.rows) expect(row.real).toEqual(row.nominal)
    const matched = project({
      start, horizonMonths: 36, paths: [],
      assumptions: {
        monthlyIncome: '1000', monthlySpending: '1000', inflation: '0.03',
        returns: { cash: '0.03', brokerage: '0.03', companies: '0.03', p2p: '0.03', physical: '0.03', crypto: '0.03', liabilities: '0.03' },
      },
    })
    for (const row of matched.paths[0]!.rows) {
      expect(new Decimal(row.real.netWorth).minus(start.totals.netWorth).abs().lt('1e-30')).toBe(true)
    }
  })

  it('a dated contribution repayment moves value from company to cash without changing net worth (D-0016)', () => {
    const run = (events: { id: string; month: string; label: string; deltas: Record<string, string> }[]) =>
      project({ start, horizonMonths: 6, paths: [], assumptions: { monthlyIncome: '0', monthlySpending: '0', events } }).paths[0]!.rows
    const without = run([])
    const withRepayment = run([{ id: 'rep', month: '2026-09', label: 'Contribution repayment', deltas: { companies: '-200000', cash: '200000' } }])
    expect(withRepayment[2]!.eventIds).toEqual(['rep'])
    expect(withRepayment.map((row) => row.nominal.netWorth)).toEqual(without.map((row) => row.nominal.netWorth))
    expect(withRepayment[2]!.nominal.byClass.cash).toBe('300000')
    expect(withRepayment[2]!.nominal.byClass.companies).toBe('100000')
  })

  it('downside and upside paths bracket the baseline; runs are pinned and deterministic', () => {
    const revision = closeMonth({ month: '2026-06', inputCutoff: '2026-07-05T00:00:00Z', data })
    const input = { start: revision, horizonMonths: 60, assumptions: { monthlyIncome: '30000', monthlySpending: '25000', liabilityPayment: '1000' } }
    const result = project(input)
    expect(result.paths.map((row) => row.name)).toEqual(['baseline', 'downside', 'upside'])
    expect(result.closeRevisionId).toBe(revision.id)
    expect(result.startComplete).toBe(true)
    const end = (name: string) => new Decimal(result.paths.find((row) => row.name === name)!.rows.at(-1)!.nominal.netWorth)
    expect(end('downside').lt(end('baseline'))).toBe(true)
    expect(end('upside').gt(end('baseline'))).toBe(true)
    expect(result.paths[0]!.rows.at(-1)!.nominal.liabilities).toBe('0')
    expect(project(input).runHash).toBe(result.runHash)
    expect(project({ ...input, horizonMonths: 61 }).runHash).not.toBe(result.runHash)
  })
})
