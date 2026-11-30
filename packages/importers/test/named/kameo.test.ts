import { describe, expect, it } from 'vitest'
import {
  ImportParseError, decodeLenientUtf8, detectNamedFormat, fixMojibake, kameoLedger, kameoParser, labelIs,
  parseKameoTransactions,
} from '../../src/index.js'
import { fixture, movements, observations } from './helpers.js'

const HEADER = 'Valuta,Kontonummer,Kontotyp,Typ,Belopp,Saldo,Datum,Referens,Beskrivning'

describe('Kameo transactions', () => {
  const result = parseKameoTransactions([fixture('kameo-transactions.csv')])
  const all = movements(result)
  const sek = all.filter((m) => m.currency === 'SEK')

  it('detects the header', () => {
    expect(kameoParser.detect(HEADER.split(','))).toBe(true)
    expect(detectNamedFormat(HEADER.split(','))).toEqual(['kameo-transactions'])
  })

  it('reads Latin-1 bytes inside a UTF-8 file, and double-encoded labels', () => {
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'encoding-mixed' }))
    const latin1 = new Uint8Array([0x4b, 0xf6, 0x70, 0x20, 0xc3, 0xa4]) // "K" ö(Latin-1) "p " ä(UTF-8)
    expect(decodeLenientUtf8(latin1)).toBe('Köp ä')
    expect(fixMojibake('TillgÃ¤ngligt')).toBe('Tillgängligt')
    expect(labelIs('Ins�ttning', 'Insättning')).toBe(true)
    expect(labelIs('INSÄTTNING', 'Insättning')).toBe(true)
    expect(kameoLedger('Tillg�ngligt f�r k�p eller uttag')).toBe('available')
    // Every row was read; the NOK exchange leg is spelled `VÃ¤xling` in the file.
    expect(result.warnings.filter((w) => w.code === 'invalid-row' || w.code === 'unknown-type')).toEqual([])
    expect(all.find((m) => m.currency === 'NOK')).toMatchObject({ sourceType: 'Växling', amount: '980' })
  })

  it('keeps external flows, interest and loan movements, and drops moves between sub-ledgers', () => {
    expect(sek.map((m) => [m.date, m.sourceType, m.amount, m.flowType])).toEqual([
      ['2025-01-05', 'Insättning', '10000', 'deposit'],
      ['2025-01-15', 'Köp', '-4000', 'buy'],
      ['2025-01-20', 'Köp', '-1000', 'buy'],
      ['2025-01-20', 'Köp', '1000', 'sell'],
      ['2025-02-15', 'Ränta', '40', 'interest'],
      ['2025-02-15', 'Amortering', '500', 'sell'],
      ['2025-02-15', 'Dröjsmålsränta', '5', 'interest'],
      ['2025-02-20', 'Uttag', '-2000', 'withdrawal'],
      ['2025-02-25', 'Växling', '-1000', 'transfer'],
    ])
    expect(result.internalRows).toBe(10)
    expect(result.summary).toMatchObject({ rows: 20, movements: 10, skipped: 10, accountRefs: ['kameo:NOK', 'kameo:SEK'] })
    expect(all.find((m) => m.flowType === 'withdrawal')).toMatchObject({ sourceId: 'PAY-0001', transferHint: { direction: 'out' } })
  })

  it('values each currency as available + reserved + outstanding loans', () => {
    expect(result.balances).toEqual([
      { currency: 'NOK', accountRef: 'kameo:NOK', openingCash: '0', available: '980', reserved: '0', loans: '0', value: '980', complete: true },
      { currency: 'SEK', accountRef: 'kameo:SEK', openingCash: '0', available: '3545', reserved: '0', loans: '3500', value: '7045', complete: true },
    ])
    const totals = observations(result).filter((o) => o.accountRef === 'kameo:SEK')
    expect(totals.every((o) => o.scope === 'account_total')).toBe(true)
    expect(totals.map((o) => [o.effectiveDate, o.amount])).toEqual([
      ['2025-01-05', '10000'], ['2025-01-10', '10000'], ['2025-01-12', '10000'], ['2025-01-15', '10000'],
      ['2025-01-20', '10000'], ['2025-02-15', '10045'], ['2025-02-20', '8045'], ['2025-02-25', '7045'],
    ])
    // The value walks with deposits, interest, withdrawals and the exchange only.
    const external = sek.filter((m) => m.flowType !== 'buy' && m.flowType !== 'sell').reduce((s, m) => s + Number(m.amount), 0)
    expect(external).toBe(7045)
  })

  it('gives the loan book at each month end and on the last day', () => {
    expect(result.loanBook).toEqual([
      { accountRef: 'kameo:NOK', date: '2025-02-25', currency: 'NOK', cash: '980', principal: '0' },
      { accountRef: 'kameo:SEK', date: '2025-01-31', currency: 'SEK', cash: '6000', principal: '4000' },
      { accountRef: 'kameo:SEK', date: '2025-02-25', currency: 'SEK', cash: '3545', principal: '3500' },
    ])
  })

  it('pairs the exchange legs across currencies', () => {
    const [out, into] = [all.find((m) => m.sourceType === 'Växling' && m.currency === 'SEK')!, all.find((m) => m.currency === 'NOK')!]
    expect(out.transferGroupHint).toMatch(/^kameo-fx:/u)
    expect(out.transferGroupHint).toBe(into.transferGroupHint)
    expect(out).toMatchObject({ fxCounter: { amount: '980', currency: 'NOK' }, fxRate: '0.98', transferHint: { counterpartyRef: 'kameo:NOK' } })
  })

  it('keeps a loan book in NOK in NOK: nothing converted, nothing dropped', () => {
    // Synthetic: kronor exchanged to NOK, lent out in NOK, repaid with interest in NOK.
    const rows = [
      '"SEK","1","Reserverade belopp","Insättning","10000,00","10000,00","2025-01-05","BG","Insättning"',
      '"SEK","1","Reserverade belopp","Köp","-4000,00","6000,00","2025-01-10","L-1","Lån 1"',
      '"SEK","1","Reserverade belopp","Växling","-3000,00","3000,00","2025-01-20","FX-1","Växling"',
      '"NOK","2","Reserverade belopp","Växling","2900,00","2900,00","2025-01-20","FX-1","Växling"',
      '"NOK","2","Reserverade belopp","Köp","-2000,00","900,00","2025-02-03","L-2","Lån 2"',
      '"NOK","2","Tillgängligt för köp eller uttag","Ränta","30,00","30,00","2025-03-03","L-2","Ränta"',
      '"NOK","2","Tillgängligt för köp eller uttag","Amortering","500,00","530,00","2025-03-03","L-2","Amortering"',
    ]
    const r = parseKameoTransactions([`${HEADER}\n${rows.join('\n')}\n`])
    expect(r.warnings).toEqual([])
    expect(r.balances).toEqual([
      { currency: 'NOK', accountRef: 'kameo:NOK', openingCash: '0', available: '530', reserved: '900', loans: '1500', value: '2930', complete: true },
      { currency: 'SEK', accountRef: 'kameo:SEK', openingCash: '0', available: '0', reserved: '3000', loans: '4000', value: '7000', complete: true },
    ])
    // Each currency has its own book, in its own unit, on its own days.
    expect(r.loanBook).toEqual([
      { accountRef: 'kameo:NOK', date: '2025-01-31', currency: 'NOK', cash: '2900', principal: '0' },
      { accountRef: 'kameo:NOK', date: '2025-02-28', currency: 'NOK', cash: '900', principal: '2000' },
      { accountRef: 'kameo:NOK', date: '2025-03-03', currency: 'NOK', cash: '1430', principal: '1500' },
      { accountRef: 'kameo:SEK', date: '2025-01-20', currency: 'SEK', cash: '3000', principal: '4000' },
    ])
    const nok = movements(r).filter((m) => m.accountRef === 'kameo:NOK')
    expect(nok.map((m) => [m.date, m.sourceType, m.amount, m.currency, m.flowType])).toEqual([
      ['2025-01-20', 'Växling', '2900', 'NOK', 'transfer'], ['2025-02-03', 'Köp', '-2000', 'NOK', 'buy'],
      ['2025-03-03', 'Ränta', '30', 'NOK', 'interest'], ['2025-03-03', 'Amortering', '500', 'NOK', 'sell'],
    ])
    expect(observations(r).filter((o) => o.accountRef === 'kameo:NOK').map((o) => [o.effectiveDate, o.unit, o.amount]))
      .toEqual([['2025-01-20', 'NOK', '2900'], ['2025-02-03', 'NOK', '2900'], ['2025-03-03', 'NOK', '2930']])
    expect(observations(r).filter((o) => o.accountRef === 'kameo:SEK').every((o) => o.unit === 'SEK')).toBe(true)
  })

  it('withholds values when the file does not start at the first deposit', () => {
    const partial = `${HEADER}\n"SEK","1","Tillgängligt för köp eller uttag","Ränta","10,00","510,00","2025-03-01","L-1","Ränta"\n`
    const r = parseKameoTransactions([partial])
    expect(observations(r)).toEqual([])
    expect(r.balances[0]).toMatchObject({ openingCash: '500', complete: false })
    expect(r.warnings).toContainEqual(expect.objectContaining({ code: 'partial-history' }))
    expect(r.loanBook).toEqual([])
    const given = parseKameoTransactions([partial], { openingLoans: { SEK: '1000' } })
    expect(observations(given).map((o) => o.amount)).toEqual(['1510'])
  })

  it('flags broken running balances', () => {
    const text = `${HEADER}\n"SEK","1","Reserverade belopp","Insättning","100","100","2025-01-01","BG","x"\n"SEK","1","Reserverade belopp","Insättning","100","250","2025-01-02","BG","x"\n`
    expect(parseKameoTransactions([text]).warnings).toContainEqual(expect.objectContaining({ code: 'balance-break' }))
  })

  it('gives the same fingerprints on re-import', () => {
    const again = parseKameoTransactions([fixture('kameo-transactions.csv')])
    expect(again.candidates).toEqual(result.candidates)
  })

  it('rejects other files', () => {
    expect(() => parseKameoTransactions(['Belopp,Typ,Datum,Valuta\n'])).toThrow(ImportParseError)
  })
})
