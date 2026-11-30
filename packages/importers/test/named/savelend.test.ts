import { describe, expect, it } from 'vitest'
import { ImportParseError, detectNamedFormat, parseSavelendTransactions, savelendLoanBook, savelendParser } from '../../src/index.js'
import { fixture, movements } from './helpers.js'

describe('SaveLend transactions', () => {
  const result = parseSavelendTransactions([
    { portfolio: 'primary', input: fixture('savelend-primary.csv') },
    { portfolio: 'andra-depå', input: fixture('savelend-andra-depa.csv') },
  ])
  const all = movements(result)

  it('detects the header', () => {
    expect(savelendParser.detect(['Belopp', 'Typ', 'Datum', ' Valuta'])).toBe(true)
    expect(detectNamedFormat(['Belopp', 'Typ', 'Datum', ' Valuta'])).toEqual(['savelend-transactions'])
  })

  it('reads one portfolio per file with slugged account refs', () => {
    expect(result.portfolios).toEqual([
      { portfolio: 'primary', accountRef: 'savelend:primary', rows: 11 },
      { portfolio: 'andra-depå', accountRef: 'savelend:andra-depa', rows: 3 },
    ])
    expect(result.summary).toMatchObject({ rows: 14, movements: 14, currencies: ['SEK'], dateRange: { from: '2025-01-10', to: '2025-02-28' } })
  })

  it('maps types', () => {
    const flow = (type: string) => all.find((m) => m.sourceType === type)!.flowType
    expect(flow('Insättning')).toBe('deposit')
    expect(flow('Investering')).toBe('buy')
    expect(flow('Köp (andrahandsmarknad)')).toBe('buy')
    expect(flow('Kapitalbelopp')).toBe('sell')
    expect(flow('Ränta')).toBe('interest')
    expect(flow('Dröjsmålsavgift')).toBe('interest')
    expect(flow('Serviceavgift')).toBe('fee')
    expect(flow('Skatt')).toBe('tax')
    expect(flow('Forward flow')).toBe('other')
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'unknown-type', message: expect.stringContaining('Forward flow') })])
  })

  it('pairs portfolio transfers', () => {
    const legs = all.filter((m) => m.sourceType === 'Depåöverföring')
    expect(legs).toHaveLength(2)
    expect(legs[0]!.transferGroupHint).toBeDefined()
    expect(legs[0]!.transferGroupHint).toBe(legs[1]!.transferGroupHint)
  })

  it('keeps identical interest rows apart', () => {
    const jan = all.filter((m) => m.sourceType === 'Ränta' && m.date === '2025-01-31')
    expect(new Set(jan.map((m) => m.fingerprint)).size).toBe(2)
  })

  it('builds a month-end loan book', () => {
    const book = savelendLoanBook(all, { accountRef: 'savelend:primary' })
    expect(book.months).toEqual([
      { accountRef: 'savelend:primary', monthEnd: '2025-01-31', currency: 'SEK', cash: '4254.0226', principal: '750', interestYtd: '0.8226' },
      { accountRef: 'savelend:primary', monthEnd: '2025-02-28', currency: 'SEK', cash: '3374.2605', principal: '630', interestYtd: '1.2339' },
    ])
    expect(book.observations.filter((o) => o.scope === 'account_total').map((o) => o.amount)).toEqual(['5004.0226', '4004.2605'])
  })

  it("gives each portfolio's loan book at month ends and on its last day", () => {
    expect(result.loanBook).toEqual([
      { accountRef: 'savelend:primary', date: '2025-01-31', currency: 'SEK', cash: '4254.0226', principal: '750' },
      { accountRef: 'savelend:primary', date: '2025-02-28', currency: 'SEK', cash: '3374.2605', principal: '630' },
      { accountRef: 'savelend:andra-depa', date: '2025-02-27', currency: 'SEK', cash: '100.75', principal: '900' },
    ])
  })

  it('gives no loan book for a file that starts after the first deposit', () => {
    const partial = parseSavelendTransactions([{ portfolio: 'late', input: 'Belopp,Typ,Datum, Valuta\n120.0000,Kapitalbelopp,2025-02-28, SEK\n' }])
    expect(partial.loanBook).toEqual([])
    expect(partial.warnings).toContainEqual(expect.objectContaining({ code: 'loan-book-unknown' }))
  })

  it('rejects files that are not SaveLend exports', () => {
    expect(() => parseSavelendTransactions([{ portfolio: 'x', input: 'Date,Amount\n2025-01-01,1\n' }])).toThrow(ImportParseError)
  })
})
