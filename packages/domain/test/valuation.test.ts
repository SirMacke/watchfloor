import { describe, expect, it } from 'vitest'
import { accountValue, monthEndCutoff, valueMonth } from '../src/index'
import type { CompanyStatement, ValuationData } from '../src/index'
import { account, fx, movement, num, pocketObs, position, price, total, zero } from './helpers'

const close = (month: string, data: ValuationData, inputCutoff = '2027-01-01T00:00:00Z', policy = {}) =>
  valueMonth({ month, inputCutoff, data, policy })

describe('month-end cutoff (plan §5.2)', () => {
  it('is the last day 23:59:59 in Europe/Stockholm, across DST', () => {
    expect(monthEndCutoff('2026-01')).toBe('2026-01-31T22:59:59.000Z')
    expect(monthEndCutoff('2026-07')).toBe('2026-07-31T21:59:59.000Z')
    expect(monthEndCutoff('2024-02')).toBe('2024-02-29T22:59:59.000Z')
    expect(monthEndCutoff('2026-01', 'UTC')).toBe('2026-01-31T23:59:59.000Z')
  })

  it('admits by effective date and by recorded-at', () => {
    const data: ValuationData = {
      accounts: [account('bank', 'cash')],
      observations: [
        total('bank', '2026-01-31', '100'),
        total('bank', '2026-02-01', '999'),
        total('bank', '2026-01-31T23:30:00+01:00', '200', 'SEK', { recordedAt: '2026-02-10T00:00:00Z' }),
      ],
    }
    expect(close('2026-01', data, '2026-02-05T00:00:00Z').totals.netWorth).toBe('100')
    expect(close('2026-01', data, '2026-02-11T00:00:00Z').totals.netWorth).toBe('200')
  })
})

describe('M1 adversarial fixtures (plan §10)', () => {
  it('multicurrency: total vs components uses exactly one scope per month', () => {
    const data: ValuationData = {
      accounts: [account('multi', 'cash', {
        valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'total' }, { effectiveFrom: '2026-02-01', mode: 'components' }],
      })],
      pockets: [{ id: 'multi-sek', accountId: 'multi', currency: 'SEK' }, { id: 'multi-eur', accountId: 'multi', currency: 'EUR' }],
      observations: [
        total('multi', '2026-01-31', '2000'),
        pocketObs('multi', 'multi-sek', '2026-01-31', '1000', 'SEK'),
        pocketObs('multi', 'multi-eur', '2026-01-31', '100', 'EUR'),
        total('multi', '2026-02-28', '2000'),
        pocketObs('multi', 'multi-sek', '2026-02-28', '1000', 'SEK'),
        pocketObs('multi', 'multi-eur', '2026-02-28', '100', 'EUR'),
      ],
      fxRates: [fx('EUR', '2026-01-30', '11'), fx('EUR', '2026-02-27', '11.5')],
    }
    const jan = close('2026-01', data)
    expect(jan.totals.netWorth).toBe('2000')
    expect(accountValue(jan, 'multi').mode).toBe('total')
    const feb = close('2026-02', data)
    expect(feb.totals.netWorth).toBe('2150')
    expect(accountValue(feb, 'multi').native).toEqual([
      { currency: 'EUR', amount: '100', baseValue: '1150', fxRate: '11.5' },
      { currency: 'SEK', amount: '1000', baseValue: '1000', fxRate: '1' },
    ])
  })

  it('partial update changes only the components it names', () => {
    const data: ValuationData = {
      accounts: [account('isk', 'brokerage', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      pockets: [{ id: 'isk-cash', accountId: 'isk', currency: 'SEK' }],
      observations: [
        position('isk', 'fund-a', '2026-01-31', '10', { snapshotSetId: 's-jan', complete: true }),
        position('isk', 'fund-b', '2026-01-31', '5', { snapshotSetId: 's-jan', complete: true }),
        pocketObs('isk', 'isk-cash', '2026-01-31', '500', 'SEK', { snapshotSetId: 's-jan', complete: true }),
        position('isk', 'fund-a', '2026-02-15', '12'),
      ],
      prices: [price('fund-a', '2026-02-27', '100'), price('fund-b', '2026-02-27', '200')],
    }
    const feb = close('2026-02', data)
    expect(feb.totals.byClass.brokerage).toBe(String(12 * 100 + 5 * 200 + 500))
    expect(feb.totals.netWorth).toBe('2700')
  })

  it('a fully sold position is retired by a newer complete set', () => {
    const data: ValuationData = {
      accounts: [account('isk', 'brokerage', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      observations: [
        position('isk', 'fund-a', '2026-01-31', '10', { snapshotSetId: 's-jan', complete: true }),
        position('isk', 'fund-b', '2026-01-31', '5', { snapshotSetId: 's-jan', complete: true }),
        position('isk', 'fund-a', '2026-02-28', '10', { snapshotSetId: 's-feb', complete: true }),
      ],
      snapshotSets: [{ id: 's-mar', accountId: 'isk', effectiveDate: '2026-03-31', recordedAt: '2025-01-01T00:00:00Z', sourceKind: 'import', complete: true }],
      prices: [price('fund-a', '2026-01-30', '100'), price('fund-b', '2026-01-30', '200')],
    }
    const policy = { freshnessLimitDays: { brokerage: 90 } }
    expect(close('2026-01', data, undefined, policy).totals.netWorth).toBe('2000')
    const feb = close('2026-02', data, undefined, policy)
    expect(feb.totals.netWorth).toBe('1000')
    expect(accountValue(feb, 'isk').components.map((row) => row.key)).toEqual(['position:fund-a'])
    const mar = close('2026-03', data, undefined, policy)
    expect(accountValue(mar, 'isk').state).toBe('zero')
    expect(mar.totals.netWorth).toBe('0')
  })

  it('missing FX excludes the component and marks the month incomplete (never rate 1)', () => {
    const data: ValuationData = {
      accounts: [account('bank', 'cash'), account('usd', 'cash')],
      observations: [total('bank', '2026-01-31', '1000'), total('usd', '2026-01-31', '50', 'USD')],
    }
    const jan = close('2026-01', data)
    expect(jan.complete).toBe(false)
    expect(jan.totals.netWorth).toBe('1000')
    expect(jan.issues.map((row) => row.kind)).toContain('missingFx')
    const usd = accountValue(jan, 'usd')
    expect(usd.flags.incomplete).toBe(true)
    expect(usd.components[0]!.included).toBe(false)
    expect(usd.components[0]!.baseValue).toBeUndefined()
  })

  it('missing price excludes the position and marks the month incomplete', () => {
    const data: ValuationData = {
      accounts: [account('isk', 'brokerage', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      observations: [position('isk', 'fund-x', '2026-01-31', '3')],
    }
    const jan = close('2026-01', data)
    expect(jan.complete).toBe(false)
    expect(jan.issues.some((row) => row.kind === 'missingPrice')).toBe(true)
  })

  it('history states: pre-opening vs unknown vs zero vs closed', () => {
    const data: ValuationData = {
      accounts: [
        account('later', 'cash', { lifecycle: [{ effectiveDate: '2026-03-01', kind: 'opened' }] }),
        account('gap', 'cash'),
        account('empty', 'cash'),
        account('gone', 'cash', { lifecycle: [{ effectiveDate: '2020-01-01', kind: 'opened' }, { effectiveDate: '2025-06-30', kind: 'closed' }] }),
        account('noopen', 'cash', { lifecycle: [] }),
      ],
      observations: [zero('empty', '2026-01-31'), total('later', '2026-03-31', '10')],
    }
    const jan = close('2026-01', data)
    expect(accountValue(jan, 'later').state).toBe('preOpening')
    expect(accountValue(jan, 'gap').state).toBe('unknown')
    expect(accountValue(jan, 'gap').value).toBeNull()
    expect(accountValue(jan, 'noopen').state).toBe('unknown')
    expect(accountValue(jan, 'empty').state).toBe('zero')
    expect(accountValue(jan, 'empty').value).toBe('0')
    expect(accountValue(jan, 'gone').state).toBe('closed')
    expect(jan.complete).toBe(false)
    expect(jan.issues.filter((row) => row.kind === 'unknownHistory').map((row) => row.accountId)).toEqual(['gap', 'noopen'])
  })

  it('a transfer across month-end leaves net worth unchanged via funds in transit', () => {
    const data: ValuationData = {
      accounts: [account('bank', 'cash'), account('broker', 'brokerage')],
      observations: [
        total('bank', '2026-01-15', '5000'), total('broker', '2026-01-15', '0'),
        total('bank', '2026-01-31', '4000'), total('broker', '2026-01-31', '0'),
        total('bank', '2026-02-28', '4000'), total('broker', '2026-02-28', '1000'),
      ],
      movements: [
        movement('bank', '2026-01-31', '-1000', 'transfer', { transferGroup: 'g1' }),
        movement('broker', '2026-02-02', '1000', 'transfer', { transferGroup: 'g1' }),
      ],
    }
    const jan = close('2026-01', data)
    expect(jan.inTransit).toHaveLength(1)
    expect(jan.totals.inTransit).toBe('1000')
    expect(jan.totals.netWorth).toBe('5000')
    const feb = close('2026-02', data)
    expect(feb.inTransit).toHaveLength(0)
    expect(feb.totals.netWorth).toBe('5000')
  })
})

describe('selection and flags', () => {
  it('latest effective date, then source precedence, then recorded-at, then id', () => {
    const base = { accounts: [account('bank', 'cash')] }
    const statement = total('bank', '2026-01-31', '100', 'SEK', { sourceKind: 'statement' })
    const imported = total('bank', '2026-01-31', '200', 'SEK', { sourceKind: 'import', recordedAt: '2026-01-31T12:00:00Z' })
    const override = total('bank', '2026-01-31', '300', 'SEK', { sourceKind: 'manualOverride', overrideReason: 'fix' })
    const older = total('bank', '2026-01-30', '400', 'SEK', { sourceKind: 'manualOverride' })
    expect(close('2026-01', { ...base, observations: [statement, imported, older] }).totals.netWorth).toBe('100')
    expect(close('2026-01', { ...base, observations: [statement, imported, override] }).totals.netWorth).toBe('300')
    const api = total('bank', '2026-01-31', '500', 'SEK', { sourceKind: 'api', recordedAt: '2026-01-31T10:00:00Z' })
    const psd2 = total('bank', '2026-01-31', '600', 'SEK', { sourceKind: 'psd2', recordedAt: '2026-01-31T11:00:00Z' })
    expect(close('2026-01', { ...base, observations: [api, psd2] }).totals.netWorth).toBe('600')
    expect(close('2026-01', { ...base, observations: [api, psd2] }, undefined, { sourcePrecedence: ['api', 'psd2'] }).totals.netWorth).toBe('500')
  })

  it('stale values beyond the freshness limit are flagged, carried and still counted', () => {
    const data: ValuationData = { accounts: [account('bank', 'cash')], observations: [total('bank', '2025-12-10', '700', 'SEK', { confidence: 'estimated' })] }
    const jan = close('2026-01', data)
    const bank = accountValue(jan, 'bank')
    expect(bank.flags).toEqual({ stale: true, carried: true, estimated: true, incomplete: false })
    expect(jan.totals.netWorth).toBe('700')
    expect(jan.complete).toBe(true)
  })

  it('prices and FX use the latest quote on or before the cutoff', () => {
    const data: ValuationData = {
      accounts: [account('ibkr', 'brokerage', { valuationModes: [{ effectiveFrom: '2020-01-01', mode: 'components' }] })],
      observations: [position('ibkr', 'etf', '2026-01-31', '2')],
      prices: [price('etf', '2026-01-29', '10', 'USD'), price('etf', '2026-01-30', '11', 'USD'), price('etf', '2026-02-02', '99', 'USD')],
      fxRates: [fx('USD', '2026-01-30', '10'), fx('USD', '2026-02-02', '50'),
        { ...fx('USD', '2026-01-30', '0.1'), fromCurrency: 'SEK', toCurrency: 'USD', provider: 'ecb' }],
    }
    const jan = close('2026-01', data)
    expect(jan.totals.netWorth).toBe('220')
    expect(jan.fx.USD).toMatchObject({ rate: '10', provider: 'riksbank' })
    const ecbOnly = close('2026-01', { ...data, fxRates: [{ ...fx('USD', '2026-01-30', '0.08'), fromCurrency: 'SEK', toCurrency: 'USD', provider: 'ecb' }] })
    expect(ecbOnly.totals.netWorth).toBe('275')
  })

  it('applies the ownership share once and subtracts liabilities once', () => {
    const data: ValuationData = {
      accounts: [account('joint', 'cash'), account('mortgage', 'liability', { liquidityTier: 5 })],
      ownershipInterests: [
        { id: 'oi-1', ownerId: 'person-demo', target: { kind: 'account', id: 'joint' }, share: '0.5', effectiveFrom: '2020-01-01' },
        { id: 'oi-2', ownerId: 'person-other', target: { kind: 'account', id: 'joint' }, share: '0.5', effectiveFrom: '2020-01-01' },
        { id: 'oi-3', ownerId: 'person-demo', target: { kind: 'entity', id: 'person-demo' }, share: '0.5', effectiveFrom: '2020-01-01' },
        { id: 'oi-4', ownerId: 'person-demo', target: { kind: 'account', id: 'mortgage' }, share: '0.5', effectiveFrom: '2020-01-01' },
        { id: 'oi-5', ownerId: 'person-other', target: { kind: 'account', id: 'mortgage' }, share: '0.5', effectiveFrom: '2020-01-01' },
      ],
      observations: [total('joint', '2026-01-31', '10000'), total('mortgage', '2026-01-31', '400000')],
    }
    const mine = close('2026-01', data, undefined, { ownerIds: ['person-demo'] })
    expect(mine.totals.byClass.cash).toBe('5000')
    expect(mine.totals.liabilities).toBe('200000')
    expect(mine.totals.netWorth).toBe('-195000')
    expect(accountValue(mine, 'mortgage').netWorthValue).toBe('-200000')
    const household = close('2026-01', data)
    expect(household.totals.netWorth).toBe('-390000')
  })
})

describe('companies in equity mode (plan §5.2, D-0008)', () => {
  const statement = (month: string, opening: string, result: string, extra: Partial<CompanyStatement> = {}): CompanyStatement => ({
    id: `st-${month}`, entityId: 'co-demo', month, currency: 'SEK', effectiveDate: `${month}-28`, recordedAt: '2025-01-01T00:00:00Z',
    sourceKind: 'statement', lines: [], complete: true, equity: { opening, result }, ...extra,
  })
  const base = (statements: CompanyStatement[], extra: Partial<ValuationData> = {}): ValuationData => ({
    accounts: [account('co', 'companies', { companyEntityId: 'co-demo', liquidityTier: 4 }), account('co-bank', 'cash', { holderId: 'co-demo' })],
    entities: [{ id: 'co-demo', name: 'Demo AB', kind: 'company' }, { id: 'person-demo', name: 'Demo Person', kind: 'person', personId: 'p' }],
    ownershipInterests: [{ id: 'oi', ownerId: 'person-demo', target: { kind: 'entity', id: 'co-demo' }, share: '1', effectiveFrom: '2020-01-01' }],
    observations: [total('co-bank', '2026-02-28', '999999')],
    companyStatements: statements, ...extra,
  })

  it('counts equity × share, keeps company-held accounts out, and reports conditional contributions', () => {
    const data = base([statement('2026-02', '100000', '25000', {
      equity: { opening: '100000', result: '25000', contributions: [{ id: 'c1', amount: '50000', conditional: true }] },
      outstandingConditionalContributions: '50000',
    })])
    const feb = valueMonth({ month: '2026-02', inputCutoff: '2027-01-01T00:00:00Z', data })
    expect(feb.totals.byClass.companies).toBe('175000')
    expect(accountValue(feb, 'co-bank').state).toBe('excluded')
    expect(feb.totals.netWorth).toBe('175000')
    expect(accountValue(feb, 'co').outstandingConditionalContributions).toBe('50000')
  })

  it('floors negative equity at zero; a guarantee becomes contingent exposure', () => {
    const negative = [statement('2026-02', '10000', '-30000')]
    const feb = valueMonth({ month: '2026-02', inputCutoff: '2027-01-01T00:00:00Z', data: base(negative) })
    expect(feb.totals.byClass.companies).toBe('0')
    expect(feb.totals.contingentExposure).toBe('0')
    const guarantees = [{ id: 'g', accountId: 'co', currency: 'SEK', outstanding: '15000', effectiveDate: '2025-01-01', recordedAt: '2025-01-01T00:00:00Z' }]
    const guaranteed = valueMonth({ month: '2026-02', inputCutoff: '2027-01-01T00:00:00Z', data: base(negative, { guarantees }) })
    expect(guaranteed.totals.byClass.companies).toBe('0')
    expect(guaranteed.totals.contingentExposure).toBe('15000')
    const counted = valueMonth({ month: '2026-02', inputCutoff: '2027-01-01T00:00:00Z', data: base(negative, { guarantees }), policy: { guaranteedDeficit: 'counted' } })
    expect(counted.totals.netWorth).toBe('-15000')
  })

  it('a later statement or manual value wins by effective date; mismatched bridges are reported', () => {
    const data = base([statement('2026-01', '0', '100', { equity: { opening: '0', result: '100', closing: '150' } })], {
      observations: [total('co', '2026-02-15', '500', 'SEK', { sourceKind: 'manualOverride' })],
    })
    const jan = valueMonth({ month: '2026-01', inputCutoff: '2027-01-01T00:00:00Z', data })
    expect(jan.totals.byClass.companies).toBe('150')
    expect(jan.issues.some((row) => row.kind === 'equityBridgeMismatch')).toBe(true)
    const feb = valueMonth({ month: '2026-02', inputCutoff: '2027-01-01T00:00:00Z', data })
    expect(feb.totals.byClass.companies).toBe('500')
  })
})

describe('physical assets in the month close', () => {
  it('values a physical account from its asset register', () => {
    const data: ValuationData = {
      accounts: [account('things', 'physical', { liquidityTier: 5 })],
      assets: [{ id: 'gpu', holderId: 'person-demo', name: 'Demo GPU', currency: 'SEK', accountId: 'things', depreciation: { method: 'straightLine', usefulLifeMonths: 24 } }],
      assetEvents: [{ id: 'buy', assetId: 'gpu', kind: 'buy', quantity: '1', cost: '24000', effectiveDate: '2025-01-31', recordedAt: '2025-01-01T00:00:00Z' }],
    }
    const jan = valueMonth({ month: '2026-01', inputCutoff: '2027-01-01T00:00:00Z', data })
    expect(num(jan.totals.byClass.physical)).toBe(12000)
    expect(accountValue(jan, 'things').flags.estimated).toBe(true)
    expect(accountValue(jan, 'things').flags.stale).toBe(false)
  })
})
