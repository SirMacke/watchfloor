// Accrued interest (D-0030): inside the value and net worth, apart from what can be withdrawn, and income as it accrues.
import { describe, expect, it } from 'vitest'
import { accountValue, buildWaterfall, closeMonth, replay, valueMonth, waterfallLines } from '../src/index'
import { Num as Decimal } from '../src/index'
import type { ValuationData, Waterfall } from '../src/index'
import { account, fx, movement, pocketObs, total } from './helpers'

const CUTOFF = '2027-06-01T00:00:00Z'
const month = (m: string, data: ValuationData) => valueMonth({ month: m, inputCutoff: CUTOFF, data })
function waterfall(from: string, to: string, data: ValuationData): Waterfall {
  const w = buildWaterfall({ opening: month(from, data), closing: month(to, data), movements: data.movements ?? [], fxRates: data.fxRates ?? [] })
  expect(w.balanced).toBe(true)
  expect(waterfallLines.reduce((sum, line) => sum.plus(w.lines[line]), new Decimal(w.opening)).eq(w.closing)).toBe(true)
  return w
}

describe('valuation with an accrued part', () => {
  it('counts the accrued part in the account, the class and net worth, and reports it apart', () => {
    const data: ValuationData = {
      accounts: [account('save', 'cash'), account('spend', 'cash')],
      // The whole value of the savings account is interest that has not been paid out.
      observations: [total('save', '2026-10-31', '214', 'SEK', { accrued: '214' }), total('spend', '2026-10-31', '5000')],
    }
    const oct = month('2026-10', data)
    const save = accountValue(oct, 'save')
    expect(save.value).toBe('214')
    expect(save.netWorthValue).toBe('214')
    expect(save.accrued).toBe('214')
    expect(save.native).toEqual([{ currency: 'SEK', amount: '214', accrued: '214', baseValue: '214', fxRate: '1' }])
    expect(save.components[0]).toMatchObject({ nativeAmount: '214', accruedNativeAmount: '214', accruedBaseValue: '214' })
    expect(oct.totals.byClass.cash).toBe('5214')
    expect(oct.totals.netWorth).toBe('5214')
    expect(oct.totals.accrued).toBe('214')
    // What can be withdrawn is the value less the accrued part.
    expect(new Decimal(oct.totals.byClass.cash).minus(oct.totals.accrued!).toFixed()).toBe('5000')
  })

  it('leaves every figure and the result shape unchanged when nothing is accrued', () => {
    const data: ValuationData = { accounts: [account('save', 'cash')], observations: [total('save', '2026-10-31', '214')] }
    const oct = month('2026-10', data)
    expect('accrued' in accountValue(oct, 'save')).toBe(false)
    expect('accrued' in accountValue(oct, 'save').native[0]!).toBe(false)
    expect('accruedNativeAmount' in accountValue(oct, 'save').components[0]!).toBe(false)
    expect('accrued' in oct.totals).toBe(false)
    // No key was added, so the content hash of a revision closed before the field existed is what a replay gives.
    const revision = closeMonth({ month: '2026-10', inputCutoff: CUTOFF, data })
    expect(JSON.stringify(revision.results)).not.toContain('ccrued')
    expect(replay(revision).identical).toBe(true)
  })

  it('applies the ownership share and the month-end rate to the accrued part', () => {
    const data: ValuationData = {
      accounts: [account('eur', 'cash', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      pockets: [{ id: 'eur-p', accountId: 'eur', currency: 'EUR' }],
      ownershipInterests: [{ id: 'half', ownerId: 'person-demo', target: { kind: 'account', id: 'eur' }, share: '0.5', effectiveFrom: '2020-01-01' }],
      observations: [pocketObs('eur', 'eur-p', '2026-10-31', '1000', 'EUR', { accrued: '40' })],
      fxRates: [fx('EUR', '2026-10-30', '11')],
    }
    const eur = accountValue(month('2026-10', data), 'eur')
    expect(eur.value).toBe('5500')
    expect(eur.accrued).toBe('220')
    expect(eur.native[0]).toMatchObject({ amount: '500', accrued: '20' })
  })

  it('keeps accrued interest owed on a loan out of the accrued part of assets', () => {
    const data: ValuationData = {
      accounts: [account('loan', 'liability'), account('save', 'cash')],
      observations: [total('loan', '2026-10-31', '10050', 'SEK', { accrued: '50' }), total('save', '2026-10-31', '1000', 'SEK', { accrued: '10' })],
    }
    const oct = month('2026-10', data)
    expect(oct.totals.liabilities).toBe('10050')
    expect(accountValue(oct, 'loan').accrued).toBe('50')
    expect(oct.totals.accrued).toBe('10')
  })

  it('carries the latest value, accrued part included, into a month without a new one', () => {
    const data: ValuationData = { accounts: [account('save', 'cash')], observations: [total('save', '2026-10-31', '10135', 'SEK', { accrued: '135' })] }
    const nov = accountValue(month('2026-11', data), 'save')
    expect(nov.accrued).toBe('135')
    expect(nov.flags.carried).toBe(true)
  })
})

describe('waterfall with accrued interest', () => {
  // 10 000 on a savings account at 15 a month; the bank pays the year's interest on 31 December.
  const data: ValuationData = {
    accounts: [account('save', 'cash')],
    observations: [
      total('save', '2026-10-31', '10135', 'SEK', { accrued: '135' }),
      total('save', '2026-11-30', '10150', 'SEK', { accrued: '150' }),
      total('save', '2026-12-31', '10165'),
      total('save', '2027-01-31', '10180.25', 'SEK', { accrued: '15.25' }),
    ],
    movements: [movement('save', '2026-12-31', '165', 'interest')],
  }

  it('recognises interest as income in the month it accrues', () => {
    const w = waterfall('2026-10', '2026-11', data)
    expect(w.lines.incomeAndPriceChange).toBe('15')
    expect(w.lines.unexplained).toBe('0')
  })

  it('treats the yearly payout as a reclassification: only the month\'s own interest is income', () => {
    const w = waterfall('2026-11', '2026-12', data)
    // The payout (165) less the accrued part it replaces (150) is what December earned.
    expect(w.lines.incomeAndPriceChange).toBe('15')
    expect(w.lines.unexplained).toBe('0')
    expect(w.closing).toBe('10165')
  })

  it('adds up to the interest paid over the year, never twice', () => {
    const months = ['2026-10', '2026-11', '2026-12', '2027-01']
    const income = months.slice(1).map((to, index) => waterfall(months[index]!, to, data).lines.incomeAndPriceChange)
    expect(income).toEqual(['15', '15', '15.25'])
    // Opening accrued 135 + income of the three months = paid out 165 + accrued again 15.25.
    expect(new Decimal(135).plus(15).plus(15).plus('15.25').toFixed()).toBe(new Decimal(165).plus('15.25').toFixed())
  })

  it('still leaves a change that no flow and no accrual explains as unexplained', () => {
    const drifting: ValuationData = {
      accounts: [account('save', 'cash')],
      observations: [total('save', '2026-10-31', '10135', 'SEK', { accrued: '135' }), total('save', '2026-11-30', '9650', 'SEK', { accrued: '150' })],
    }
    const w = waterfall('2026-10', '2026-11', drifting)
    expect(w.lines.incomeAndPriceChange).toBe('15')
    expect(w.lines.unexplained).toBe('-500')
  })

  it('accrues in a foreign currency at the opening rate and leaves the rest to FX translation', () => {
    const foreign: ValuationData = {
      accounts: [account('eur', 'cash', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      pockets: [{ id: 'eur-p', accountId: 'eur', currency: 'EUR' }],
      observations: [pocketObs('eur', 'eur-p', '2026-10-31', '1010', 'EUR', { accrued: '10' }), pocketObs('eur', 'eur-p', '2026-11-30', '1012', 'EUR', { accrued: '12' })],
      fxRates: [fx('EUR', '2026-10-30', '11'), fx('EUR', '2026-11-27', '12')],
    }
    const w = waterfall('2026-10', '2026-11', foreign)
    expect(w.lines.incomeAndPriceChange).toBe('22')
    expect(w.lines.fxTranslation).toBe('1012')
    expect(w.lines.unexplained).toBe('0')
  })
})
