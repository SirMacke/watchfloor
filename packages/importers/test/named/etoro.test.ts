import { describe, expect, it } from 'vitest'
import {
  ImportParseError, detectNamedFormat, etoroActivityPnlByMonth, parseEtoroStatement, reconstructMonthEndBalances,
  sheetDate, sheetDecimal,
} from '../../src/index.js'
import type { SheetRows } from '../../src/index.js'
import { fixtureText, movements, observations } from './helpers.js'

const sheets = JSON.parse(fixtureText('etoro-statement.json')) as { accountActivity: SheetRows; closedPositions: SheetRows; accountSummary: SheetRows }

describe('eToro statement', () => {
  const result = parseEtoroStatement(sheets)
  const all = movements(result)
  const byType = (type: string) => all.filter((m) => m.sourceType === type)

  it('detects the activity and closed-positions sheets', () => {
    expect(detectNamedFormat(sheets.accountActivity[0]!)).toEqual(['etoro-statement/account-activity'])
    expect(detectNamedFormat(sheets.closedPositions[0]!)).toEqual(['etoro-statement/closed-positions'])
  })

  it('reads cells as numbers or text', () => {
    expect(sheetDecimal(-0.30000000000000004)).toBe('-0.3')
    expect(sheetDecimal('(100.00)')).toBe('-100')
    expect(sheetDecimal('1,234.5')).toBe('1234.5')
    expect(sheetDecimal('15 %')).toBe('15')
    expect(sheetDecimal('-')).toBeUndefined()
    expect(sheetDecimal(1e-7)).toBe('0.0000001')
    expect(sheetDate('31/01/2025 22:00:00')).toBe('2025-01-31')
    expect(sheetDate(new Date(Date.UTC(2025, 0, 31)))).toBe('2025-01-31')
  })

  it('uses realised equity change as the movement amount', () => {
    expect(byType('Deposit')[0]).toMatchObject({ flowType: 'deposit', amount: '500', transferHint: { direction: 'in', label: 'PayPal' } })
    expect(byType('Open Position')[0]).toMatchObject({ flowType: 'buy', amount: '0', cashAmount: '-200', quantity: '2.5', sourceId: '1000000001' })
    expect(byType('Open Position')[0]!.instrument).toEqual({ name: 'EXMPL', symbol: 'EXMPL', currency: 'USD', assetType: 'Stocks' })
    expect(byType('Position closed')[0]).toMatchObject({ flowType: 'sell', amount: '30.3', realizedPnl: '30.3', cashAmount: '230.3', quantity: '-2.5' })
    expect(byType('Commission')[0]).toMatchObject({ flowType: 'fee', amount: '0', fee: '1' })
    expect(byType('SDRT')[0]).toMatchObject({ flowType: 'tax', amount: '-0.3' })
    expect(byType('SDRT')[0]!.instrument?.currency).toBe('GBP')
    expect(byType('Withdraw Request')[0]).toMatchObject({ flowType: 'withdrawal', amount: '-100' })
    expect(byType('Start Copy')[0]).toMatchObject({ flowType: 'other', amount: '0' })
    expect(result.warnings).toEqual([expect.objectContaining({ code: 'unknown-type', message: expect.stringContaining('Mystery Event') })])
  })

  it('movements reconcile to the realised-equity ledger', () => {
    const total = all.reduce((sum, m) => sum + Number(m.amount), 0)
    expect(total).toBeCloseTo(426.1, 9)
    expect(result.ledger.at(-1)).toEqual({ date: '2025-02-21', realizedEquity: '426.1', balance: '326.1' })
    const rebuilt = reconstructMonthEndBalances(all, { accountRef: 'etoro', currency: 'USD', date: '2025-02-28', amount: '426.1' })
    expect(rebuilt.map((o) => [o.effectiveDate, o.amount])).toEqual([['2025-01-31', '501.1'], ['2025-02-28', '426.1']])
  })

  it('emits account-total anchors from the summary', () => {
    expect(observations(result).map((o) => [o.scope, o.effectiveDate, o.unit, o.amount])).toEqual([
      ['account_total', '2024-12-31', 'USD', '0'],
      ['account_total', '2025-02-28', 'USD', '430.55'],
    ])
    expect(result.summaryValues?.values.Withdrawals).toBe('-100')
  })

  it('reads closed positions and cross-checks realised P/L', () => {
    expect(result.closedPositions).toEqual([expect.objectContaining({
      positionId: '1000000001', side: 'Long', amount: '200', units: '2.5', openDate: '2025-01-03', closeDate: '2025-02-10',
      profit: '30.3', isin: 'US0000000009', assetType: 'Stocks',
    })])
    expect(result.realizedPnlByMonth).toEqual({ '2025-02': '30.3' })
    expect(etoroActivityPnlByMonth(result)).toEqual(result.realizedPnlByMonth)
  })

  it('warns when the realised-equity column breaks and rejects other sheets', () => {
    const activity = sheets.accountActivity.map((row) => [...row])
    activity[4]![6] = 999
    const broken = parseEtoroStatement({ accountActivity: activity })
    expect(broken.warnings.map((w) => w.code)).toContain('balance-break')
    expect(() => parseEtoroStatement({ accountActivity: [['Foo', 'Bar']] })).toThrow(ImportParseError)
  })
})
