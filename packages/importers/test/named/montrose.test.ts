import { describe, expect, it } from 'vitest'
import {
  ImportParseError, montroseMonthEndHoldings, detectNamedFormat, inferMontroseAccountType, montroseMonthEndPositions, montroseParser,
  parseMontroseTransactions,
} from '../../src/index.js'
import { MONTROSE_HOLDINGS } from './holdings-files.js'
import { fixture, movements } from './helpers.js'

const HEADER = 'Datum,Typ,Konto,Värdepapper / Beskr.,Ticker,ISIN,Antal,Kurs,Kursvaluta,Totalt,Totalvaluta,Courtage,Courtagevaluta'

describe('Montrose transactions', () => {
  const result = parseMontroseTransactions(fixture('montrose-transactions.csv'), { accounts: { '9000001': { type: 'ISK' } } })
  const all = movements(result)
  const of = (account: string) => all.filter((m) => m.accountRef === `montrose:${account}`)

  it('detects the header, BOM included', () => {
    expect(montroseParser.detect(`﻿${HEADER}`.split(','))).toBe(true)
    expect(detectNamedFormat(HEADER.split(','))).toEqual(['montrose-transactions'])
    expect(montroseParser.detect(['Datum', 'Typ', 'Konto', 'Belopp'])).toBe(false)
  })

  it('splits accounts by Konto', () => {
    expect(result.accounts).toEqual([
      { number: '9000001', accountRef: 'montrose:9000001', type: 'ISK', typeSource: 'config', rows: 9, from: '2025-01-10', to: '2025-03-20' },
      { number: '9000002', accountRef: 'montrose:9000002', type: 'unknown', typeSource: 'inferred', rows: 4, from: '2025-02-01', to: '2025-03-25' },
    ])
    expect(result.summary).toMatchObject({ rows: 13, currencies: ['SEK'], accountRefs: ['montrose:9000001', 'montrose:9000002'] })
    expect(inferMontroseAccountType('ISK 9000001')).toBe('ISK')
    expect(inferMontroseAccountType('Depå 9000002')).toBe('AF')
  })

  it('maps types and marks deposits as external flows', () => {
    const flow = (type: string) => all.find((m) => m.sourceType === type)!.flowType
    expect(flow('Insättning')).toBe('deposit')
    expect(flow('Uttag')).toBe('withdrawal')
    expect(flow('Köp')).toBe('buy')
    expect(flow('Sälj')).toBe('sell')
    expect(flow('Utdelning')).toBe('dividend')
    expect(flow('Överföring')).toBe('transfer')
    expect(flow('Okänd typ')).toBe('other')
    const swish = all.find((m) => m.description === 'Swish')!
    expect(swish).toMatchObject({ amount: '1500', flowTypeHint: 'transfer', transferHint: { direction: 'in', label: 'Swish', confidence: 'medium' } })
    expect(result.warnings.map((w) => w.code)).toEqual(['unknown-type', 'courtage-assumed'])
  })

  it('splits brokerage into its own fee, whether Totalt includes it or not', () => {
    const buys = of('9000001').filter((m) => m.sourceType === 'Köp')
    // Totalt −501 = 5 × 100 + 1 (included), −1000 = 10 × 100 (excluded), foreign price (assumed included).
    expect(buys.map((m) => [m.date, m.amount, m.quantity, m.fee])).toEqual([
      ['2025-02-15', '-319', '3', '1.5'],
      ['2025-02-10', '-1000', '10', '1'],
      ['2025-02-05', '-500', '5', '1'],
    ])
    const fees = of('9000001').filter((m) => m.sourceType === 'Courtage')
    expect(fees.map((m) => m.amount)).toEqual(['-1', '-1.5', '-1', '-1'])
    const sell = all.find((m) => m.sourceType === 'Sälj')!
    expect(sell).toMatchObject({ amount: '480', quantity: '-4', price: '120', instrument: { isin: 'SE0000000101', symbol: 'EXIND', currency: 'SEK' } })
    const cash = of('9000001').reduce((sum, m) => sum + Number(m.amount), 0)
    expect(cash).toBeCloseTo(1981.5, 6)
  })

  it('pairs transfers between the accounts in the file', () => {
    const legs = all.filter((m) => m.sourceType === 'Överföring')
    expect(legs).toHaveLength(2)
    expect(legs[0]!.transferGroupHint).toMatch(/^montrose:/u)
    expect(legs[0]!.transferGroupHint).toBe(legs[1]!.transferGroupHint)
  })

  it('rebuilds month-end positions per ISIN', () => {
    const positions = montroseMonthEndPositions(result, 'montrose:9000001')
    expect(positions.map((p) => [p.effectiveDate, p.unit, p.quantity])).toEqual([
      ['2025-02-28', 'SE0000000101', '15'],
      ['2025-02-28', 'US0000000303', '3'],
      ['2025-03-31', 'SE0000000101', '11'],
      ['2025-03-31', 'US0000000303', '3'],
    ])
    expect(montroseMonthEndPositions(result, 'montrose:9000002').map((p) => [p.unit, p.quantity])).toEqual([['SE0000000202', '2.5']])
  })

  it('gives stable fingerprints when rows are reordered', () => {
    const text = new TextDecoder().decode(fixture('montrose-transactions.csv')).replace(/^﻿/u, '')
    const [header, ...rows] = text.trim().split(/\r\n/u)
    const reordered = parseMontroseTransactions([header, ...rows.reverse()].join('\n'))
    expect(new Set(movements(reordered).map((m) => m.fingerprint))).toEqual(new Set(all.map((m) => m.fingerprint)))
  })

  it('honours an explicit courtage setting', () => {
    const r = parseMontroseTransactions(`${HEADER}\n2025-02-10,Köp,1,Fond,,SE0000000999,1,10,SEK,-10,SEK,1,SEK\n`, { courtageIncluded: false })
    expect(movements(r).map((m) => m.amount)).toEqual(['-10', '-1'])
  })

  it('rejects other files', () => {
    expect(() => parseMontroseTransactions('Datum;Konto;Typ av transaktion\n')).toThrow(ImportParseError)
  })
})

describe('Montrose month-end holdings', () => {
  const [holdings, ...others] = montroseMonthEndHoldings(parseMontroseTransactions(MONTROSE_HOLDINGS))

  it('rebuilds positions per ISIN from the first trade to the last row; a full sale is reported once as zero', () => {
    expect(others).toEqual([])
    expect(holdings!.accountRef).toBe('montrose:9100001')
    expect(holdings!.positions.map((p) => [p.effectiveDate, p.unit, p.quantity])).toEqual([
      ['2025-01-31', 'SE0000000901', '12.3456'],
      ['2025-01-31', 'XS0000000001', '10'],
      ['2025-02-28', 'SE0000000901', '18.8456'],
      ['2025-02-28', 'XS0000000001', '10'],
      ['2025-03-31', 'SE0000000901', '18.8456'],
      ['2025-03-31', 'XS0000000001', '0'],
      ['2025-04-30', 'SE0000000901', '18.8456'],
    ])
    expect(holdings!.positions.every((p) => p.scope === 'position' && p.derivation === 'reconstructed' && p.anchorDate === '2025-01-15')).toBe(true)
  })

  it('names the instruments from the file: fractional units make a fund, the ticker is kept', () => {
    expect(holdings!.instruments).toEqual([
      { key: 'SE0000000901', name: 'Exempel Global', isin: 'SE0000000901', currency: 'SEK', kind: 'fund' },
      { key: 'XS0000000001', name: 'Exempel ETP Guld', isin: 'XS0000000001', symbol: 'EXGLD', currency: 'SEK', kind: 'security' },
    ])
  })

  it('prices each instrument at its last trade of the month', () => {
    expect(holdings!.prices.map((p) => [p.date, p.key, p.price, p.currency])).toEqual([
      ['2025-01-15', 'SE0000000901', '101.25', 'SEK'],
      ['2025-01-20', 'XS0000000001', '50', 'SEK'],
      ['2025-02-25', 'SE0000000901', '103.5', 'SEK'],
      ['2025-03-05', 'XS0000000001', '55', 'SEK'],
    ])
  })

  it('also gives the holdings on the last day when the file ends inside a month', () => {
    // Without the closing deposit the file ends on 2025-03-05; its month end has not happened when it is imported.
    const short = MONTROSE_HOLDINGS.split('\r\n').filter((line) => !line.startsWith('2025-04-30')).join('\r\n')
    const [h] = montroseMonthEndHoldings(parseMontroseTransactions(short))
    expect(h!.positions.slice(-4).map((p) => [p.effectiveDate, p.unit, p.quantity])).toEqual([
      ['2025-03-31', 'SE0000000901', '18.8456'], ['2025-03-31', 'XS0000000001', '0'],
      ['2025-03-05', 'SE0000000901', '18.8456'], ['2025-03-05', 'XS0000000001', '0'],
    ])
    expect(new Set(h!.positions.map((p) => p.sourceFingerprint)).size).toBe(h!.positions.length)
  })

  it('gives the same fingerprints when parsed again', () => {
    const again = montroseMonthEndHoldings(parseMontroseTransactions(MONTROSE_HOLDINGS))[0]!
    expect(again.positions.map((p) => p.sourceFingerprint)).toEqual(holdings!.positions.map((p) => p.sourceFingerprint))
  })
})
