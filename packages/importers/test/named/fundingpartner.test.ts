import { describe, expect, it } from 'vitest'
import {
  ImportParseError, detectNamedFile, fundingpartnerParser, parseFundingpartnerTransactions, readWorkbookSheets, runNamedImport,
} from '../../src/index.js'
import { fixture, movements, observations } from './helpers.js'

const sheetOf = async (name: string) => (await readWorkbookSheets(fixture(name)))[0]!.rows

describe('FundingPartner past transactions', async () => {
  const result = parseFundingpartnerTransactions([await sheetOf('fundingpartner-SEK.xlsx'), await sheetOf('fundingpartner-EUR.xlsx')])
  const all = movements(result)
  const sek = all.filter((m) => m.currency === 'SEK')

  it('detects the workbook, also below a title row', async () => {
    expect(fundingpartnerParser.detect(['Transaktionsdatum', 'Låntagare', 'Lånenummer', 'Beskrivning', 'Valuta', 'Investerat belopp', 'Avdrag', 'Nettoränta'])).toBe(true)
    expect(await detectNamedFile({ fileName: 'a.xlsx', bytes: fixture('fundingpartner-SEK.xlsx') })).toMatchObject({ format: 'fundingpartner-transactions', container: 'xlsx' })
    expect(await detectNamedFile({ fileName: 'b.xlsx', bytes: fixture('fundingpartner-EUR.xlsx') })).toMatchObject({ format: 'fundingpartner-transactions' })
  })

  it('maps descriptions to flows and splits borrower payments', () => {
    expect(sek.map((m) => [m.date, m.sourceType, m.amount, m.flowType])).toEqual([
      ['2025-01-03', 'Inbetalning', '20000', 'deposit'],
      ['2025-01-10', 'Utbetalning till låntagare', '-15000', 'buy'],
      ['2025-01-20', 'Till annan valuta', '-2000', 'transfer'],
      ['2025-02-10', 'Inbetalning från låntagare', '1000', 'sell'],
      ['2025-02-10', 'Bruttoränta', '125', 'interest'],
      ['2025-02-10', 'Plattformsarvode', '-25', 'fee'],
      ['2025-03-10', 'Inbetalning från låntagare', '1000', 'sell'],
      ['2025-03-10', 'Nettoränta', '90', 'interest'],
      ['2025-03-31', 'Automatisk utbetalning', '-3000', 'withdrawal'],
      ['2025-03-31', 'Okänd händelse', '0', 'other'],
    ])
    expect(sek.find((m) => m.flowType === 'buy')).toMatchObject({ sourceId: 'FP-1001', counterparty: 'Exempel Bygg AB' })
    expect(sek.find((m) => m.flowType === 'withdrawal')).toMatchObject({ transferHint: { direction: 'out', confidence: 'medium' } })
    expect(result.warnings.map((w) => w.code)).toEqual(['unknown-type'])
  })

  it('values each currency as cash + disbursed − repaid principal', () => {
    expect(result.balances).toEqual([
      { currency: 'EUR', accountRef: 'fundingpartner:EUR', cash: '76.5', loans: '100', value: '176.5', complete: true },
      { currency: 'SEK', accountRef: 'fundingpartner:SEK', cash: '2190', loans: '13000', value: '15190', complete: true },
    ])
    expect(observations(result).filter((o) => o.unit === 'SEK').map((o) => [o.scope, o.effectiveDate, o.amount])).toEqual([
      ['account_total', '2025-01-03', '20000'], ['account_total', '2025-01-10', '20000'], ['account_total', '2025-01-20', '18000'],
      ['account_total', '2025-02-10', '18100'], ['account_total', '2025-03-10', '18190'], ['account_total', '2025-03-31', '15190'],
    ])
    expect(observations(result).filter((o) => o.unit === 'EUR').map((o) => o.amount)).toEqual(['175', '175', '176.5'])
  })

  it('gives the loan book at each month end and on the last day', () => {
    expect(result.loanBook!.filter((b) => b.currency === 'SEK')).toEqual([
      { accountRef: 'fundingpartner:SEK', date: '2025-01-31', currency: 'SEK', cash: '3000', principal: '15000' },
      { accountRef: 'fundingpartner:SEK', date: '2025-02-28', currency: 'SEK', cash: '4100', principal: '14000' },
      { accountRef: 'fundingpartner:SEK', date: '2025-03-31', currency: 'SEK', cash: '2190', principal: '13000' },
    ])
    const eur = result.loanBook!.filter((b) => b.currency === 'EUR')
    expect(eur.at(-1)).toMatchObject({ cash: '76.5', principal: '100' })
  })

  it('pairs transfers between the currency accounts', () => {
    const out = all.find((m) => m.sourceType === 'Till annan valuta')!
    const into = all.find((m) => m.sourceType === 'Från annan valuta')!
    expect(out.transferGroupHint).toBe(into.transferGroupHint)
    expect(out).toMatchObject({ fxCounter: { amount: '175', currency: 'EUR' }, fxRate: '0.0875', transferHint: { counterpartyRef: 'fundingpartner:EUR' } })
  })

  it('keeps a loan book in NOK in NOK: nothing converted, nothing dropped', () => {
    // Synthetic: one workbook per currency, kronor moved to the NOK account and lent out there.
    const header = ['Transaktionsdatum', 'Beskrivning', 'Valuta', 'Investerat belopp', 'Avdrag', 'Nettoränta', 'Annan valuta']
    const r = parseFundingpartnerTransactions([
      [header, ['2025-01-03', 'Inbetalning', 'SEK', 20000, null, null, null], ['2025-01-10', 'Till annan valuta', 'SEK', -10000, null, null, 'NOK']],
      [header, ['2025-01-10', 'Från annan valuta', 'NOK', 9800, null, null, 'SEK'], ['2025-01-15', 'Utbetalning till låntagare', 'NOK', -9000, null, null, null],
        ['2025-02-15', 'Inbetalning från låntagare', 'NOK', 1090, 1000, 90, null]],
    ])
    expect(r.warnings).toEqual([])
    expect(r.balances).toEqual([
      { currency: 'NOK', accountRef: 'fundingpartner:NOK', cash: '1890', loans: '8000', value: '9890', complete: true },
      { currency: 'SEK', accountRef: 'fundingpartner:SEK', cash: '10000', loans: '0', value: '10000', complete: true },
    ])
    expect(r.loanBook).toEqual([
      { accountRef: 'fundingpartner:NOK', date: '2025-01-31', currency: 'NOK', cash: '800', principal: '9000' },
      { accountRef: 'fundingpartner:NOK', date: '2025-02-15', currency: 'NOK', cash: '1890', principal: '8000' },
      { accountRef: 'fundingpartner:SEK', date: '2025-01-10', currency: 'SEK', cash: '10000', principal: '0' },
    ])
    const nok = movements(r).filter((m) => m.accountRef === 'fundingpartner:NOK')
    expect(nok.map((m) => [m.date, m.amount, m.currency, m.flowType])).toEqual([
      ['2025-01-10', '9800', 'NOK', 'transfer'], ['2025-01-15', '-9000', 'NOK', 'buy'], ['2025-02-15', '1000', 'NOK', 'sell'], ['2025-02-15', '90', 'NOK', 'interest'],
    ])
    expect(observations(r).filter((o) => o.accountRef === 'fundingpartner:NOK').map((o) => [o.effectiveDate, o.unit, o.amount]))
      .toEqual([['2025-01-10', 'NOK', '9800'], ['2025-01-15', 'NOK', '9800'], ['2025-02-15', 'NOK', '9890']])
    // The exchange is one transfer between the two currency accounts, at the rate the platform gave.
    const out = movements(r).find((m) => m.sourceType === 'Till annan valuta')!
    expect(out).toMatchObject({ fxCounter: { amount: '9800', currency: 'NOK' }, fxRate: '0.98', transferHint: { counterpartyRef: 'fundingpartner:NOK' } })
  })

  it('withholds values for a partial history', () => {
    const header = ['Transaktionsdatum', 'Beskrivning', 'Valuta', 'Investerat belopp', 'Avdrag', 'Nettoränta']
    const r = parseFundingpartnerTransactions([[header, ['2025-05-01', 'Inbetalning från låntagare', 'SEK', 110, 100, 10]]])
    expect(observations(r)).toEqual([])
    expect(r.warnings).toContainEqual(expect.objectContaining({ code: 'partial-history' }))
    const given = parseFundingpartnerTransactions([[header, ['2025-05-01', 'Inbetalning från låntagare', 'SEK', 110, 100, 10]]], { opening: { SEK: { cash: '0', loans: '500' } } })
    expect(observations(given).map((o) => o.amount)).toEqual(['510'])
  })

  it('tolerates rounding dips of a few öre in a complete history', () => {
    const header = ['Transaktionsdatum', 'Beskrivning', 'Valuta', 'Investerat belopp', 'Avdrag', 'Nettoränta']
    const r = parseFundingpartnerTransactions([[header,
      ['2025-05-01', 'Inbetalning', 'SEK', 1000, null, null],
      ['2025-05-02', 'Utbetalning till låntagare', 'SEK', -1000, null, null],
      ['2025-06-01', 'Inbetalning från låntagare', 'SEK', 110.01, 100.02, 9.99],
      ['2025-06-02', 'Automatisk utbetalning', 'SEK', -110.02, null, null],
    ]])
    expect(r.warnings.map((w) => w.code)).not.toContain('partial-history')
    expect(r.balances[0]).toMatchObject({ cash: '-0.01', loans: '899.98', value: '899.97', complete: true })
    // A loan book cannot hold negative cash: the cent comes off the principal, the book's total stays.
    expect(r.loanBook!.at(-1)).toMatchObject({ cash: '0', principal: '899.97' })
  })

  it('runs end to end from the workbooks with one source per currency', async () => {
    const run = await runNamedImport('fundingpartner-transactions', [
      { fileName: 'sek.xlsx', bytes: fixture('fundingpartner-SEK.xlsx') }, { fileName: 'eur.xlsx', bytes: fixture('fundingpartner-EUR.xlsx') },
    ])
    expect(run.sources.map((s) => [s.key, s.label])).toEqual([['fundingpartner:EUR', 'FundingPartner EUR'], ['fundingpartner:SEK', 'FundingPartner SEK']])
    expect(run.result.candidates).toEqual(result.candidates)
  })

  it('rejects other sheets', () => {
    expect(() => parseFundingpartnerTransactions([[['Date', 'Amount']]])).toThrow(ImportParseError)
  })
})
