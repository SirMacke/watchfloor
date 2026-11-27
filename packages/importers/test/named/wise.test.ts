import { describe, expect, it } from 'vitest'
import { detectNamedFormat, parseWiseStatements } from '../../src/index.js'
import { fixture, fixtureText, movements, observations } from './helpers.js'

describe('Wise statements', () => {
  const files = ['wise-SEK.csv', 'wise-EUR.csv', 'wise-USD.csv'].map(fixture)
  const result = parseWiseStatements(files, { ownNames: ['Test Person'] })
  const all = movements(result)
  const byId = (id: string, currency?: string) => all.find((m) => m.sourceId === id && (!currency || m.currency === currency))!

  it('detects the header', () => {
    const header = fixtureText('wise-SEK.csv').split('\n')[0]!.split(',').map((h) => h.replace(/"/gu, ''))
    expect(detectNamedFormat(header)).toEqual(['wise-statement'])
  })

  it('maps rows and keeps fee rows separate', () => {
    expect(result.warnings).toEqual([])
    expect(byId('TRANSFER-100')).toMatchObject({ flowType: 'deposit', amount: '1000', fee: '2', transferHint: { direction: 'in', confidence: 'medium' } })
    expect(byId('FEE-TRANSFER-100')).toMatchObject({ flowType: 'fee', amount: '-2', sourceType: 'FEE/MONEY_ADDED' })
    expect(byId('TRANSFER-300')).toMatchObject({ flowType: 'withdrawal', transferHint: { direction: 'out', label: 'Test Person', confidence: 'high' } })
    expect(byId('CARD-400')).toMatchObject({ flowType: 'payment', flowTypeHint: 'spending', counterparty: 'Exempel Cafe' })
  })

  it('links both legs of a conversion across currency files', () => {
    const sek = byId('CONVERSION-200', 'SEK')
    const eur = byId('CONVERSION-200', 'EUR')
    expect(sek).toMatchObject({ flowType: 'fx', amount: '-500', fxRate: '0.087', fxCounter: { amount: '43.5', currency: 'EUR' } })
    expect(eur).toMatchObject({ flowType: 'fx', amount: '43.5' })
    expect(sek.transferGroupHint).toBe('wise-fx:CONVERSION-200')
    expect(eur.transferGroupHint).toBe(sek.transferGroupHint)
  })

  it('emits end-of-day pockets from the running balance', () => {
    expect(observations(result).map((o) => [o.effectiveDate, o.unit, o.amount])).toEqual([
      ['2025-01-05', 'SEK', '998'],
      ['2025-01-10', 'SEK', '498'],
      ['2025-02-20', 'SEK', '196.5'],
      ['2025-01-10', 'EUR', '43.5'],
      ['2025-01-15', 'EUR', '31.2'],
    ])
    expect(result.balances).toEqual([
      { currency: 'SEK', rows: 5, opening: '0', closing: '196.5' },
      { currency: 'EUR', rows: 2, opening: '0', closing: '31.2' },
    ])
  })

  it('flags a broken running balance', () => {
    const text = fixtureText('wise-SEK.csv').replace(',498.00,', ',497.00,')
    const broken = parseWiseStatements([text])
    expect(broken.warnings.map((w) => w.code)).toContain('balance-break')
  })

  it('without owner names, an outgoing transfer is a payment', () => {
    const plain = parseWiseStatements(files)
    expect(movements(plain).find((m) => m.sourceId === 'TRANSFER-300')!.flowType).toBe('payment')
  })
})
