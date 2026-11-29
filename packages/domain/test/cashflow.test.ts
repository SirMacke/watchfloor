import { describe, expect, it } from 'vitest'
import { cashFlow, cashFlowBaseline, tagCostSeries, withoutTagSpending } from '../src/index'
import type { Movement } from '../src/index'
import { account, fx, movement } from './helpers'

const accounts = [account('bank', 'cash'), account('card', 'liability'), account('save', 'cash')]

describe('cash flow (plan §15.1)', () => {
  it('computes income, consumption, savings and savings rate with principal shown separately', () => {
    const movements: Movement[] = [
      movement('bank', '2026-03-25', '30000', 'income', { category: 'other' }),
      movement('bank', '2026-03-02', '-12000', 'spending', { category: 'housing' }),
      movement('card', '2026-03-10', '-9000', 'spending', { category: 'groceries' }),
      movement('bank', '2026-03-28', '-3000', 'debtPrincipal'),
      movement('bank', '2026-03-28', '-9000', 'transfer', { transferGroup: 'card-pay' }),
      movement('card', '2026-03-28', '9000', 'transfer', { transferGroup: 'card-pay' }),
      movement('bank', '2026-03-29', '-5000', 'transfer', { transferGroup: 'save' }),
      movement('save', '2026-03-29', '5000', 'transfer', { transferGroup: 'save' }),
    ]
    const [march] = cashFlow({ movements, from: '2026-03', to: '2026-03', accounts, coverage: 'assumeComplete' })
    expect(march).toMatchObject({
      income: '30000', disposableIncome: '30000', consumption: '21000', savings: '9000', savingsRate: '0.3', debtPrincipal: '3000', suppressed: [],
    })
    expect(march!.byCategory.housing).toBe('12000')
    expect(march!.byCategory.groceries).toBe('9000')
  })

  it('refunds offset their original category; own-company salary is income, dividends and contribution repayments are not', () => {
    const purchase = movement('bank', '2026-04-03', '-2000', 'spending', { category: 'leisure' })
    const movements: Movement[] = [
      purchase,
      movement('bank', '2026-04-09', '500', 'refund', { refundOf: purchase.id }),
      movement('bank', '2026-04-25', '25000', 'income', { sourceRef: 'own-company-salary' }),
      movement('bank', '2026-04-26', '-6000', 'tax'),
      movement('bank', '2026-04-27', '40000', 'dividend'),
      movement('bank', '2026-04-28', '100000', 'contributionRepayment', { counterpartyAccountId: 'co' }),
      movement('bank', '2026-04-29', '-1000', 'spending', { splits: [{ amount: '-600', category: 'groceries' }, { amount: '-400', category: 'transport' }] }),
    ]
    const [april] = cashFlow({ movements, from: '2026-04', to: '2026-04', accounts, coverage: 'assumeComplete' })
    expect(april).toMatchObject({
      income: '25000', taxes: '-6000', disposableIncome: '19000', consumption: '2500', dividends: '40000', contributionRepayments: '100000',
    })
    expect(april!.byCategory).toMatchObject({ leisure: '1500', groceries: '600', transport: '400' })
    const withDividends = cashFlow({ movements, from: '2026-04', to: '2026-04', accounts, coverage: 'assumeComplete', includeDividends: true })[0]!
    expect(withDividends.income).toBe('65000')
  })

  it('suppresses the savings rate without income, coverage or FX instead of reporting low spending', () => {
    const movements: Movement[] = [
      movement('bank', '2026-05-02', '-500', 'spending'),
      movement('bank', '2026-06-25', '20000', 'income'),
      movement('bank', '2026-07-25', '20000', 'income'),
      movement('bank', '2026-07-26', '-100', 'spending', { currency: 'USD' }),
    ]
    const months = cashFlow({
      movements, from: '2026-05', to: '2026-08', accounts,
      coverage: [{ accountId: 'bank', from: '2026-05', to: '2026-07' }, { accountId: 'save', from: '2026-01', to: '2026-12' }],
    })
    expect(months.map((row) => [row.month, row.savingsRate, row.suppressed])).toEqual([
      ['2026-05', null, ['nonpositiveIncome']],
      ['2026-06', '1', []],
      ['2026-07', null, ['missingFx']],
      ['2026-08', null, ['nonpositiveIncome', 'inadequateCoverage']],
    ])
    expect(months[3]!.missingCoverage).toEqual(['bank'])
    const withFx = cashFlow({ movements, from: '2026-07', to: '2026-07', accounts, coverage: 'assumeComplete', fxRates: [fx('USD', '2026-07-24', '10')] })[0]!
    expect(withFx).toMatchObject({ consumption: '1000', savingsRate: '0.95' })
    expect(cashFlowBaseline(months)).toEqual({ monthlyIncome: '20000', monthlySpending: '0', months: ['2026-06'] })
  })

  it('requires coverage only in the months an account was open (D-0026)', () => {
    const life = [
      account('old', 'cash', { lifecycle: [{ effectiveDate: '2020-01-01', kind: 'opened' }, { effectiveDate: '2026-05-31', kind: 'closed' }] }),
      account('new', 'cash', { lifecycle: [{ effectiveDate: '2026-07-10', kind: 'opened' }] }),
    ]
    const months = cashFlow({
      movements: [], from: '2026-05', to: '2026-08', accounts: life,
      coverage: [{ accountId: 'old', from: '2020-01', to: '2026-05' }, { accountId: 'new', from: '2026-08', to: '2026-08' }],
    })
    expect(months.map((row) => [row.month, row.requiredCoverage, row.missingCoverage])).toEqual([
      ['2026-05', ['old'], []], ['2026-06', [], []], ['2026-07', ['new'], ['new']], ['2026-08', ['new'], []],
    ])
    expect(months[2]!.suppressed).toContain('inadequateCoverage')
  })

  it('builds a cumulative cost series for a spending tag from its first purchase (D-0019)', () => {
    const movements: Movement[] = [
      movement('bank', '2026-02-10', '-8000', 'spending', { tags: ['motorcycle'], category: 'transport' }),
      movement('bank', '2026-04-01', '-3000', 'spending', { splits: [{ amount: '-2500', tags: ['motorcycle'] }, { amount: '-500' }] }),
      movement('bank', '2026-04-15', '500', 'refund', { tags: ['motorcycle'] }),
      movement('bank', '2026-04-20', '-90000', 'investmentReallocation', { tags: ['motorcycle'] }),
      movement('bank', '2026-01-05', '-100', 'spending', { tags: ['holiday'] }),
    ]
    const series = tagCostSeries({ movements, tag: 'motorcycle', to: '2026-05' })
    expect(series.firstDate).toBe('2026-02-10')
    expect(series.total).toBe('10000')
    expect(series.series).toEqual([
      { month: '2026-02', cost: '8000', cumulative: '8000' },
      { month: '2026-03', cost: '0', cumulative: '8000' },
      { month: '2026-04', cost: '2000', cumulative: '10000' },
      { month: '2026-05', cost: '0', cumulative: '10000' },
    ])
    const chart = withoutTagSpending([
      { month: '2026-01', netWorth: '100000' }, { month: '2026-02', netWorth: '92000' }, { month: '2026-04', netWorth: '90000' },
    ], series)
    expect(chart.map((row) => row.withoutTag)).toEqual(['100000', '100000', '100000'])
  })
})
