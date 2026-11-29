import { describe, expect, it } from 'vitest'
import {
  ImportParseError, detectNamedFile, exportCoverage, parseEtoroStatement, readEtoroWorkbook, readWorkbookSheets, runNamedImport,
  savelendPortfolioFromFileName,
} from '../../src/index.js'
import type { NamedMovementCandidate, NamedParseResult, SheetRows } from '../../src/index.js'
import { fixture, fixtureText } from './helpers.js'

const sheets = JSON.parse(fixtureText('etoro-statement.json')) as { accountActivity: SheetRows; closedPositions: SheetRows; accountSummary: SheetRows }
const file = (name: string, as = name) => ({ fileName: as, bytes: fixture(name) })

describe('eToro workbook', () => {
  it('reads the sheets the parser expects from the xlsx', async () => {
    const input = await readEtoroWorkbook(fixture('etoro-account-statement.xlsx'))
    expect(input.accountActivity[0]).toEqual(sheets.accountActivity[0])
    expect(input.accountActivity).toHaveLength(sheets.accountActivity.length)
    expect(input.closedPositions?.[1]?.[0]).toBe('1000000001')
    const fromXlsx = parseEtoroStatement(input)
    const fromJson = parseEtoroStatement(sheets)
    expect(fromXlsx.candidates.map((c) => c.kind === 'movement' ? c.fingerprint : c.sourceFingerprint))
      .toEqual(fromJson.candidates.map((c) => c.kind === 'movement' ? c.fingerprint : c.sourceFingerprint))
  })

  it('rejects files that are not workbooks', async () => {
    await expect(readWorkbookSheets(fixture('wise-EUR.csv'))).rejects.toThrow(ImportParseError)
  })
})

describe('named format detection and runs', () => {
  it('detects each named format from its bytes', async () => {
    const detected = await Promise.all([
      'avanza-transactions.csv', 'savelend-primary.csv', 'wise-EUR.csv', 'paypal-activity.csv', 'etoro-account-statement.xlsx',
    ].map((name) => detectNamedFile(file(name))))
    expect(detected.map((d) => d.format)).toEqual(['avanza-transactions', 'savelend-transactions', 'wise-statement', 'paypal-activity', 'etoro-statement'])
    expect((await detectNamedFile({ fileName: 'bank.csv', bytes: new TextEncoder().encode('Date,Text,Amount\n2025-01-01,x,1\n') })).format).toBeNull()
  })

  it('takes the SaveLend portfolio from the file name', () => {
    expect(savelendPortfolioFromFileName('transactions_Andra depå_20250101-20250228.csv')).toBe('Andra depå')
    expect(savelendPortfolioFromFileName('savelend-primary.csv')).toBe('primary')
  })

  it('lists one source per account, portfolio or currency balance', async () => {
    const avanza = await runNamedImport('avanza-transactions', [file('avanza-transactions.csv')])
    expect(avanza.sources.map((s) => [s.key, s.accountType])).toEqual([
      ['avanza:1111111', 'unknown'], ['avanza:2222222', 'KF'], ['avanza:3333333', 'SPAR'],
    ])
    const wise = await runNamedImport('wise-statement', ['wise-EUR.csv', 'wise-SEK.csv', 'wise-USD.csv'].map((n) => file(n)))
    expect(wise.sources.map((s) => s.key)).toEqual(['wise|EUR', 'wise|SEK']) // the USD balance has no rows
    const savelend = await runNamedImport('savelend-transactions', [file('savelend-primary.csv'), file('savelend-andra-depa.csv')])
    expect(savelend.sources.map((s) => s.label)).toEqual(['Portfolio andra-depa', 'Portfolio primary'])
    const etoro = await runNamedImport('etoro-statement', [file('etoro-account-statement.xlsx')])
    expect(etoro.sources).toMatchObject([{ key: 'etoro', currencies: ['USD'], from: '2024-12-31', to: '2025-02-28' }])
  })

  it('export coverage: whole months between the first and last row of each file, overlapping files joined (D-0027)', async () => {
    const mv = (accountRef: string, date: string) => ({ kind: 'movement', accountRef, date, amount: '-1', currency: 'SEK' }) as NamedMovementCandidate
    const fileOf = (...moves: NamedMovementCandidate[]) => ({ candidates: moves, warnings: [] }) as unknown as NamedParseResult
    // One file: every account in it is complete over the file's span, even one with rows in a single month.
    expect(exportCoverage([fileOf(mv('a', '2025-01-15'), mv('b', '2025-03-10'), mv('a', '2025-04-03'))], [])).toEqual([
      { accountRef: 'a', from: '2025-02-01', to: '2025-03-31' }, { accountRef: 'b', from: '2025-02-01', to: '2025-03-31' },
    ])
    // Yearly files with a gap between them: the gap (and the partial months at either end) stays unknown.
    expect(exportCoverage([fileOf(mv('a', '2024-01-03'), mv('a', '2024-12-28')), fileOf(mv('a', '2025-01-02'), mv('a', '2025-12-30'))], [])).toEqual([
      { accountRef: 'a', from: '2024-02-01', to: '2024-11-30' }, { accountRef: 'a', from: '2025-02-01', to: '2025-11-30' },
    ])
    // Overlapping files are one export; rows on the first and last day make those months whole.
    expect(exportCoverage([fileOf(mv('a', '2024-06-30'), mv('a', '2024-12-31')), fileOf(mv('a', '2024-01-01'), mv('a', '2024-06-30'))], [])).toEqual([
      { accountRef: 'a', from: '2024-01-01', to: '2024-12-31' },
    ])
    // A running balance that does not follow means rows are missing: nothing is claimed.
    expect(exportCoverage([fileOf(mv('a', '2024-01-01'), mv('a', '2024-12-31'))], [{ code: 'balance-break', message: 'x' }])).toEqual([])
    // The named runs record it: the PayPal fixture lists January 3 to February 28, so February is complete.
    const paypal = await runNamedImport('paypal-activity', [file('paypal-activity.csv')])
    expect(paypal.coverage).toEqual([{ accountRef: 'paypal', from: '2025-02-01', to: '2025-02-28' }])
    const avanza = await runNamedImport('avanza-transactions', [file('avanza-transactions.csv')])
    expect(avanza.coverage?.map((c) => c.accountRef)).toEqual(['avanza:1111111', 'avanza:2222222', 'avanza:3333333'])
  })

  it('pairs Avanza transfers across files', async () => {
    const text = fixtureText('avanza-transactions.csv').split('\r\n')
    const header = text[0]!
    const out = text.find((l) => l.includes('Överföring till Avanzakonto'))!
    const into = text.find((l) => l.includes('Överföring från Avanzakonto'))!
    const enc = (lines: string[]) => new TextEncoder().encode(lines.join('\r\n') + '\r\n')
    const run = await runNamedImport('avanza-transactions', [{ fileName: 'a.csv', bytes: enc([header, out]) }, { fileName: 'b.csv', bytes: enc([header, into]) }])
    const legs = run.result.candidates.filter((c) => c.kind === 'movement')
    expect(legs).toHaveLength(2)
    expect(legs[0]!.kind === 'movement' && legs[0]!.transferGroupHint).toBeTruthy()
    expect(legs.map((l) => l.kind === 'movement' && l.transferGroupHint)).toEqual([legs[0]!.kind === 'movement' && legs[0]!.transferGroupHint, legs[0]!.kind === 'movement' && legs[0]!.transferGroupHint])
  })
})
