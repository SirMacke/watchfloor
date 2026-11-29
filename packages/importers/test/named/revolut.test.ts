import { describe, expect, it } from 'vitest'
import { ImportParseError, detectNamedFormat, parseRevolutStatements, revolutParser, runNamedImport } from '../../src/index.js'
import { fixture, movements, observations } from './helpers.js'

const HEADER = 'Typ,Produkt,Startdatum,Slutfört datum,Beskrivning,Belopp,Avgift,Valuta,State,Saldo'

describe('Revolut statement', () => {
  const result = parseRevolutStatements([fixture('revolut-SEK.csv'), fixture('revolut-EUR.csv')], { ownNames: ['Test Person'] })
  const all = movements(result)
  const byText = (text: string) => all.find((m) => m.description === text)!

  it('detects Swedish and English headers', () => {
    expect(revolutParser.detect(HEADER.split(','))).toBe(true)
    expect(detectNamedFormat(HEADER.split(','))).toEqual(['revolut-statement'])
    expect(revolutParser.detect('Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance'.split(','))).toBe(true)
  })

  it('imports completed rows only, dated by completion', () => {
    expect(result.skippedStates).toEqual({ AVVISAD: 1, 'ÅTERFÖRD': 1 })
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'skipped-state', message: expect.stringContaining('2 row(s)') }))
    expect(result.summary).toMatchObject({ rows: 14, skipped: 2, currencies: ['EUR', 'SEK'] })
    expect(byText('Exempel Kafé')).toMatchObject({ date: '2025-01-06', amount: '-45.5', flowType: 'payment', flowTypeHint: 'spending' })
  })

  it('maps types', () => {
    expect(byText('Påfyllning via kort')).toMatchObject({ flowType: 'deposit', transferHint: { direction: 'in', confidence: 'medium' } })
    expect(all.find((m) => m.sourceType === 'Kortåterbetalning')).toMatchObject({ flowType: 'refund', amount: '45.5' })
    expect(byText('Till Exempel Vän')).toMatchObject({ flowType: 'payment' })
    expect(byText('Från Test Person')).toMatchObject({ flowType: 'deposit', transferHint: { confidence: 'high' } })
    expect(byText('Till Flexibelt konto')).toMatchObject({ flowType: 'transfer', transferHint: { direction: 'out', confidence: 'high' } })
    expect(byText('Något')).toMatchObject({ flowType: 'other' })
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'unknown-type', message: expect.stringContaining('Okänd händelse') }))
  })

  it('splits the fee and keeps the running balance whole', () => {
    expect(result.warnings.filter((w) => w.code === 'balance-break')).toEqual([])
    const exchange = all.filter((m) => m.currency === 'SEK' && m.date === '2025-01-10')
    expect(exchange.map((m) => [m.flowType, m.amount])).toEqual([['fx', '-200'], ['fee', '-1']])
    const current = all.filter((m) => m.accountRef === 'revolut:aktuellt' && m.currency === 'SEK').reduce((s, m) => s + Number(m.amount), 0)
    expect(current).toBeCloseTo(849, 6)
  })

  it('emits one end-of-day balance per product and currency', () => {
    const obs = observations(result)
    expect(obs.filter((o) => o.accountRef === 'revolut:aktuellt' && o.unit === 'SEK').map((o) => [o.effectiveDate, o.amount])).toEqual([
      ['2025-01-02', '1000'], ['2025-01-06', '954.5'], ['2025-01-10', '753.5'], ['2025-01-15', '653.5'], ['2025-01-20', '603.5'],
      ['2025-01-25', '1103.5'], ['2025-01-28', '1149'], ['2025-01-30', '1149'], ['2025-02-01', '849'],
    ])
    expect(obs.filter((o) => o.accountRef === 'revolut:sparande').map((o) => [o.scope, o.amount])).toEqual([['pocket', '100']])
    expect(obs.filter((o) => o.unit === 'EUR').map((o) => o.amount)).toEqual(['17.4', '12.4'])
  })

  it('pairs exchanges across currency files and vault transfers across products', () => {
    const sek = all.find((m) => m.flowType === 'fx' && m.currency === 'SEK')!
    const eur = all.find((m) => m.flowType === 'fx' && m.currency === 'EUR')!
    expect(sek.transferGroupHint).toBe(eur.transferGroupHint)
    expect(sek).toMatchObject({ fxCounter: { amount: '17.4', currency: 'EUR' }, fxRate: '0.087' })
    const vault = [byText('Till SEK-valv'), byText('Från Aktuellt')]
    expect(vault.map((m) => m.accountRef)).toEqual(['revolut:aktuellt', 'revolut:sparande'])
    expect(vault[0]!.transferGroupHint).toMatch(/^revolut:/u)
    expect(vault[0]!.transferGroupHint).toBe(vault[1]!.transferGroupHint)
  })

  it('lists one source per product and currency', async () => {
    const run = await runNamedImport('revolut-statement', [
      { fileName: 'sek.csv', bytes: fixture('revolut-SEK.csv') }, { fileName: 'eur.csv', bytes: fixture('revolut-EUR.csv') },
    ], { ownNames: ['Test Person'] })
    expect(run.sources.map((s) => [s.key, s.label])).toEqual([
      ['revolut:aktuellt|EUR', 'Revolut Aktuellt EUR'], ['revolut:aktuellt|SEK', 'Revolut Aktuellt SEK'], ['revolut:sparande|SEK', 'Revolut Sparande SEK'],
    ])
  })

  it('rejects other files', () => {
    expect(() => parseRevolutStatements(['Datum,Belopp\n'])).toThrow(ImportParseError)
  })
})
