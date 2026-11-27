import { describe, expect, it } from 'vitest'
import { detectNamedFormat, parsePaypalActivity, paypalFlowType } from '../../src/index.js'
import { fixture, fixtureText, movements, observations } from './helpers.js'

describe('PayPal activity', () => {
  const result = parsePaypalActivity(fixture('paypal-activity.csv'))
  const all = movements(result)
  const byId = (id: string) => all.find((m) => m.sourceId === id)!

  it('detects Swedish and English headers', () => {
    const header = fixtureText('paypal-activity.csv').split('\r\n')[0]!.split('","').map((h) => h.replace(/"/gu, ''))
    expect(detectNamedFormat(header)).toEqual(['paypal-activity'])
    expect(detectNamedFormat(['Date', 'Time', 'Type', 'Currency', 'Gross', 'Fee', 'Net', 'Transaction ID', 'Balance'])).toEqual(['paypal-activity'])
  })

  it('parses Swedish amounts, skips memo rows and maps types', () => {
    expect(result.warnings).toEqual([])
    expect(result.summary).toMatchObject({ rows: 8, skipped: 1, currencies: ['EUR', 'SEK', 'USD'] })
    expect(byId('PPFAKE0001')).toMatchObject({ flowType: 'deposit', amount: '200', transferHint: { direction: 'in' } })
    expect(byId('PPFAKE0004')).toMatchObject({ flowType: 'payment', flowTypeHint: 'spending', amount: '-18.5', counterparty: 'Exempelbutiken Ltd' })
    expect(byId('PPFAKE0007')).toMatchObject({ flowType: 'refund', amount: '9.99' })
    expect(byId('PPFAKE0008')).toMatchObject({ flowType: 'withdrawal', amount: '-1205' })
    expect(all.some((m) => m.sourceId === 'PPFAKE0005')).toBe(false)
    expect(paypalFlowType('Webbaserad betalning')).toBe('payment')
  })

  it('splits fees from gross', () => {
    expect(byId('PPFAKE0006')).toMatchObject({ amount: '1250', fee: '45', flowTypeHint: 'income' })
    expect(byId('PPFAKE0006/fee')).toMatchObject({ amount: '-45', flowType: 'fee' })
    const unsplit = movements(parsePaypalActivity(fixture('paypal-activity.csv'), { splitFees: false }))
    expect(unsplit.find((m) => m.sourceId === 'PPFAKE0006')!.amount).toBe('1205')
  })

  it('links conversion legs', () => {
    const out = byId('PPFAKE0002')
    const into = byId('PPFAKE0003')
    expect(out).toMatchObject({ flowType: 'fx', amount: '-200', fxCounter: { amount: '18.5', currency: 'USD' }, fxRate: '0.0925' })
    expect(into.fxCounter).toEqual({ amount: '-200', currency: 'SEK' })
    expect(out.transferGroupHint).toBe(into.transferGroupHint)
  })

  it('emits end-of-day balances per currency', () => {
    expect(observations(result).map((o) => [o.effectiveDate, o.unit, o.amount])).toEqual([
      ['2025-01-03', 'SEK', '0'],
      ['2025-01-03', 'USD', '0'],
      ['2025-02-15', 'SEK', '1205'],
      ['2025-02-20', 'EUR', '9.99'],
      ['2025-02-28', 'SEK', '0'],
    ])
  })

  it('reads the English export with dot decimals', () => {
    const english = [
      '"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","Transaction ID","Reference Txn ID","Balance","Balance Impact"',
      '"01/02/2025","10:00:00","CET","Fake Shop","Express Checkout Payment","Completed","USD","-1,234.50","0.00","-1,234.50","ENFAKE1","","-1,234.50","Debit"',
    ].join('\n')
    const parsed = parsePaypalActivity(english)
    expect(movements(parsed)[0]).toMatchObject({ date: '2025-02-01', amount: '-1234.5', flowType: 'payment' })
  })

  it('warns when the running balance breaks', () => {
    const lines = fixtureText('paypal-activity.csv').split('\r\n')
    const index = lines.findIndex((l) => l.includes('PPFAKE0006'))
    const at = lines[index]!.lastIndexOf('"1 205,00"')
    expect(at).toBeGreaterThan(0)
    lines[index] = `${lines[index]!.slice(0, at)}"1 200,00"${lines[index]!.slice(at + 10)}`
    const broken = parsePaypalActivity(lines.join('\r\n'))
    expect(broken.warnings.map((w) => w.code)).toContain('balance-break')
  })
})
