import { describe, expect, it } from 'vitest'
import {
  ImportParseError, avanzaMonthEndHoldings, avanzaMonthEndPositions, avanzaParser, detectNamedFormat, inferAvanzaAccountType,
  parseAvanzaTransactions, reconstructMonthEndBalances,
} from '../../src/index.js'
import { AVANZA_HOLDINGS } from './holdings-files.js'
import { fixture, fixtureText, movements } from './helpers.js'

describe('Avanza transactions', () => {
  const result = parseAvanzaTransactions(fixture('avanza-transactions.csv'), {
    accounts: { '2222222': { type: 'KF', accountRef: 'demo:kf' } },
  })
  const all = movements(result)
  const byType = (type: string) => all.filter((m) => m.sourceType === type)

  it('detects the header and identifies itself', () => {
    const header = fixtureText('avanza-transactions.csv').split(/\r?\n/u)[0]!.split(';')
    expect(avanzaParser.detect(header)).toBe(true)
    expect(detectNamedFormat(header)).toEqual(['avanza-transactions'])
    expect(result.parserId).toBe('avanza-transactions')
    expect(result.parserVersion).toBe('1')
  })

  it('maps transaction types to flow types and shared hints', () => {
    expect(byType('Köp')[0]).toMatchObject({ flowType: 'buy', flowTypeHint: 'investment_reallocation' })
    expect(byType('Sälj')[0]).toMatchObject({ flowType: 'sell', realizedPnl: '480.51', quantity: '-5' })
    expect(byType('Utdelning')[0]).toMatchObject({ flowType: 'dividend', flowTypeHint: 'dividend', amount: '25' })
    expect(byType('Preliminärskatt')[0]).toMatchObject({ flowType: 'tax', amount: '-7.5' })
    expect(byType('Avkastningsskatt')[0]).toMatchObject({ flowType: 'tax', accountRef: 'demo:kf' })
    expect(byType('Uttag av riskkostnad')[0]).toMatchObject({ flowType: 'fee', amount: '-3.1' })
    expect(byType('Inlåningsränta')).toHaveLength(2)
    expect(byType('Insättning')[0]).toMatchObject({ flowType: 'deposit', flowTypeHint: 'transfer' })
  })

  it('splits brokerage into its own fee movement without changing the cash total', () => {
    const buy = byType('Köp').find((m) => m.instrument?.isin === 'US0000000001')!
    expect(buy).toMatchObject({ amount: '-10000', fee: '19.9', quantity: '10', price: '100', fxRate: '10' })
    expect(buy.instrument).toEqual({ name: 'Exempel Tech Inc', isin: 'US0000000001', currency: 'USD' })
    const fees = byType('Courtage')
    expect(fees.map((f) => f.amount).sort()).toEqual(['-19.49', '-19.9'])
    const unsplit = movements(parseAvanzaTransactions(fixture('avanza-transactions.csv'), { splitFees: false }))
    const total = (list: typeof all) => list.reduce((sum, m) => sum + Number(m.amount), 0)
    expect(total(all)).toBeCloseTo(total(unsplit), 6)
    expect(unsplit.find((m) => m.sourceType === 'Köp' && m.instrument?.isin === 'US0000000001')!.amount).toBe('-10019.9')
  })

  it('hints and pairs own-account transfers between Avanza accounts', () => {
    const out = byType('Delåterköp AVA internt')[0]!
    const into = byType('Överföring från delåterköp')[0]!
    expect(out.transferHint).toEqual({ direction: 'out', counterpartyRef: 'avanza:3333333', confidence: 'high' })
    expect(into.transferHint).toEqual({ direction: 'in', counterpartyRef: 'demo:kf', confidence: 'high' })
    expect(out.transferGroupHint).toBeDefined()
    expect(out.transferGroupHint).toBe(into.transferGroupHint)
    expect(byType('Uttag')[0]!.transferHint).toEqual({ direction: 'out', label: '9999-0000000', confidence: 'medium' })
  })

  it('reports accounts with configured or inferred types', () => {
    expect(result.accounts).toEqual([
      { number: '1111111', accountRef: 'avanza:1111111', type: 'unknown', typeSource: 'inferred', rows: 8, from: '2025-01-20', to: '2025-03-31' },
      { number: '2222222', accountRef: 'demo:kf', type: 'KF', typeSource: 'config', rows: 5, from: '2025-01-02', to: '2025-03-31' },
      { number: '3333333', accountRef: 'avanza:3333333', type: 'SPAR', typeSource: 'inferred', rows: 3, from: '2025-03-05', to: '2025-03-31' },
    ])
    expect(inferAvanzaAccountType(['Uttag av riskkostnad'])).toBe('KF')
    const mismatch = parseAvanzaTransactions(fixture('avanza-transactions.csv'), { accounts: { '3333333': { type: 'ISK' } } })
    expect(mismatch.warnings.map((w) => w.code)).toContain('account-type-mismatch')
  })

  it('warns on unknown types and bad rows, and keeps exact duplicates apart', () => {
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'unknown-type', message: expect.stringContaining('Okänd händelse') }),
      expect.objectContaining({ code: 'invalid-row', line: 18 }),
    ])
    expect(byType('Okänd händelse')[0]!.flowType).toBe('other')
    const swish = byType('Insättning').filter((m) => m.description === 'Direktinsättning via Swish')
    expect(swish).toHaveLength(2)
    expect(swish[0]!.fingerprint).not.toBe(swish[1]!.fingerprint)
  })

  it('is stable on re-import and on reordered rows', () => {
    const text = fixtureText('avanza-transactions.csv')
    const [header, ...rows] = text.trim().split(/\r?\n/u)
    const reordered = [header, ...rows.reverse()].join('\n')
    const again = parseAvanzaTransactions(reordered, { accounts: { '2222222': { type: 'KF', accountRef: 'demo:kf' } } })
    expect(new Set(movements(again).map((m) => m.fingerprint))).toEqual(new Set(all.map((m) => m.fingerprint)))
  })

  it('rebuilds month-end positions and anchored cash balances', () => {
    const positions = avanzaMonthEndPositions(result, 'avanza:1111111')
    expect(positions.map((p) => [p.effectiveDate, p.unit, p.quantity])).toEqual([
      ['2025-02-28', 'US0000000001', '10'],
      ['2025-03-31', 'US0000000001', '5'],
    ])
    expect(positions[0]).toMatchObject({ scope: 'position', derivation: 'reconstructed' })
    const balances = reconstructMonthEndBalances(all, { accountRef: 'avanza:3333333', currency: 'SEK', date: '2025-03-31', amount: '1503.33' })
    expect(balances.map((b) => [b.effectiveDate, b.amount])).toEqual([['2025-03-31', '1503.33']])
    const earlier = reconstructMonthEndBalances(all, { accountRef: 'avanza:3333333', currency: 'SEK', date: '2025-03-31', amount: '1503.33' }, { from: '2025-02-01' })
    expect(earlier.map((b) => [b.effectiveDate, b.amount])).toEqual([['2025-02-28', '0'], ['2025-03-31', '1503.33']])
  })

  it('rejects other files', () => {
    expect(() => parseAvanzaTransactions('a;b;c\n1;2;3\n')).toThrow(ImportParseError)
  })
})

describe('Avanza month-end holdings', () => {
  const [holdings, ...others] = avanzaMonthEndHoldings(parseAvanzaTransactions(AVANZA_HOLDINGS))

  it('rebuilds positions with fractional fund units; a full sale reaches zero once', () => {
    expect(others).toEqual([])
    expect(holdings!.accountRef).toBe('avanza:5550001')
    expect(holdings!.positions.map((p) => [p.effectiveDate, p.unit, p.quantity])).toEqual([
      ['2025-05-31', 'SE0000000801', '3.2105'],
      ['2025-05-31', 'US0000000901', '4'],
      ['2025-06-30', 'SE0000000801', '3.2105'],
      ['2025-06-30', 'US0000000901', '0'],
      ['2025-07-31', 'SE0000000801', '5'],
    ])
  })

  it('describes the instruments and prices them in the instrument currency; brokerage rows are ignored', () => {
    expect(holdings!.instruments).toEqual([
      { key: 'SE0000000801', name: 'Testfond Sverige', isin: 'SE0000000801', currency: 'SEK', kind: 'fund' },
      { key: 'US0000000901', name: 'Exempel Bolag B', isin: 'US0000000901', currency: 'USD', kind: 'security' },
    ])
    expect(holdings!.prices.map((p) => [p.date, p.key, p.price, p.currency])).toEqual([
      ['2025-05-05', 'SE0000000801', '155.75', 'SEK'],
      ['2025-05-20', 'US0000000901', '25', 'USD'],
      ['2025-06-12', 'US0000000901', '27.5', 'USD'],
      ['2025-07-01', 'SE0000000801', '160', 'SEK'],
    ])
  })
})
