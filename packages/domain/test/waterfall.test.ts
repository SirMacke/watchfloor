import { describe, expect, it } from 'vitest'
import { Num as Decimal } from '../src/index'
import { buildWaterfall, valueMonth, waterfallLines } from '../src/index'
import type { Movement, ValuationData, Waterfall } from '../src/index'
import { account, fx, movement, pocketObs, position, price, total } from './helpers'

const month = (m: string, data: ValuationData) => valueMonth({ month: m, inputCutoff: '2027-01-01T00:00:00Z', data })
const sumLines = (w: Waterfall) => waterfallLines.reduce((acc, line) => acc.plus(w.lines[line]), new Decimal(w.opening))

function waterfall(data: ValuationData, extra: { flowCoverage?: readonly string[] | 'all' } = {}) {
  const w = buildWaterfall({ opening: month('2026-01', data), closing: month('2026-02', data), movements: data.movements ?? [], fxRates: data.fxRates ?? [], ...extra })
  expect(w.balanced).toBe(true)
  expect(sumLines(w).eq(w.closing)).toBe(true)
  return w
}

describe('waterfall (research planning-domain §2)', () => {
  it('splits a foreign pocket into flows at transaction FX, own change and FX translation', () => {
    const data: ValuationData = {
      accounts: [account('eur', 'cash', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      pockets: [{ id: 'eur-p', accountId: 'eur', currency: 'EUR' }],
      observations: [pocketObs('eur', 'eur-p', '2026-01-31', '100', 'EUR'), pocketObs('eur', 'eur-p', '2026-02-28', '110', 'EUR')],
      fxRates: [fx('EUR', '2026-01-30', '11'), fx('EUR', '2026-02-27', '12')],
      movements: [movement('eur', '2026-02-10', '10', 'income', { currency: 'EUR', transactionFx: { baseCurrency: 'SEK', rate: '11.5' } })],
    }
    const w = waterfall(data)
    expect(w.opening).toBe('1100')
    expect(w.closing).toBe('1320')
    expect(w.lines.externalFlows).toBe('115')
    // Closing local 110 × ΔFX 1 = 110, plus flows at opening FX (110) less at transaction FX (115) = -5.
    expect(w.lines.fxTranslation).toBe('105')
    expect(w.lines.unexplained).toBe('0')
  })

  it('own-account transfers net to zero, also across month-end', () => {
    const data: ValuationData = {
      accounts: [account('bank', 'cash'), account('save', 'cash')],
      observations: [
        total('bank', '2026-01-31', '9000'), total('save', '2026-01-31', '1000'),
        total('bank', '2026-02-28', '7000'), total('save', '2026-02-28', '3000'),
      ],
      movements: [
        // In February: one within the month and a second leg of a January transfer.
        movement('bank', '2026-02-05', '-1500', 'transfer', { transferGroup: 't1' }),
        movement('save', '2026-02-06', '1500', 'transfer', { transferGroup: 't1' }),
        movement('bank', '2026-01-31', '-500', 'transfer', { transferGroup: 't0' }),
        movement('save', '2026-02-01', '500', 'transfer', { transferGroup: 't0' }),
        movement('bank', '2026-02-20', '-500', 'transfer', { transferGroup: 't2' }),
        movement('save', '2026-02-20', '500', 'transfer', { transferGroup: 't2' }),
      ],
    }
    const jan = month('2026-01', data)
    expect(jan.totals.netWorth).toBe('10500')
    const w = waterfall(data)
    expect(w.lines.internalTransfers).toBe('0')
    expect(w.closing).toBe('10000')
    // Balances fell by 500 overall with no flow recorded: that is unexplained, not hidden.
    expect(w.lines.unexplained).toBe('-500')
    expect(w.lines.externalFlows).toBe('0')
  })

  it('debt principal and contribution repayments move value inside the boundary', () => {
    const data: ValuationData = {
      accounts: [account('bank', 'cash'), account('loan', 'liability'), account('co', 'companies', { companyEntityId: 'co-demo' })],
      observations: [
        total('bank', '2026-01-31', '20000'), total('loan', '2026-01-31', '100000'), total('co', '2026-01-31', '300000'),
        total('bank', '2026-02-28', '115000'), total('loan', '2026-02-28', '95000'), total('co', '2026-02-28', '210000'),
      ],
      movements: [
        movement('bank', '2026-02-25', '-5000', 'debtPrincipal', { counterpartyAccountId: 'loan' }),
        movement('bank', '2026-02-26', '100000', 'contributionRepayment', { counterpartyAccountId: 'co' }),
      ],
    }
    const w = waterfall(data)
    expect(w.lines.internalTransfers).toBe('0')
    expect(w.lines.externalFlows).toBe('0')
    expect(w.lines.unexplained).toBe('0')
    // The company also made 10,000 in the month: equity fell by 90,000 against a 100,000 repayment.
    expect(w.lines.incomeAndPriceChange).toBe('10000')
    const loan = w.accounts.find((row) => row.accountId === 'loan')!
    expect(loan.lines.internalTransfers).toBe('5000')
  })

  it('price change is attributed only where flows are covered; buying inside an account moves nothing', () => {
    const data: ValuationData = {
      accounts: [account('isk', 'brokerage', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      pockets: [{ id: 'isk-cash', accountId: 'isk', currency: 'SEK' }],
      observations: [
        pocketObs('isk', 'isk-cash', '2026-01-31', '1000', 'SEK', { snapshotSetId: 'a', complete: true }),
        position('isk', 'fund', '2026-01-31', '10', { snapshotSetId: 'a', complete: true }),
        pocketObs('isk', 'isk-cash', '2026-02-28', '0', 'SEK', { snapshotSetId: 'b', complete: true }),
        position('isk', 'fund', '2026-02-28', '20', { snapshotSetId: 'b', complete: true }),
      ],
      prices: [price('fund', '2026-01-30', '100'), price('fund', '2026-02-27', '110')],
      movements: [movement('isk', '2026-02-10', '-1000', 'investmentReallocation')],
    }
    const covered = waterfall(data, { flowCoverage: ['isk'] })
    expect(covered.lines.incomeAndPriceChange).toBe('200')
    expect(covered.lines.unexplained).toBe('0')
    const uncovered = waterfall(data)
    expect(uncovered.lines.unexplained).toBe('200')
  })

  it('accounts that are unknown in one month go to coverage change, fees and tax have their own line', () => {
    const movements: Movement[] = [movement('bank', '2026-02-27', '-50', 'fee'), movement('bank', '2026-02-27', '-950', 'tax')]
    const data: ValuationData = {
      accounts: [account('bank', 'cash'), account('new', 'cash')],
      observations: [total('bank', '2026-01-31', '5000'), total('bank', '2026-02-28', '4000'), total('new', '2026-02-28', '700')],
      movements,
    }
    const w = waterfall(data)
    expect(w.incomplete).toBe(true)
    expect(w.lines.feesAndTax).toBe('-1000')
    expect(w.lines.coverageChange).toBe('700')
  })
})
