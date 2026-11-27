import { describe, expect, it } from 'vitest'
import {
  ImportParseError, detectNamedFile, parseEtoroStatement, readEtoroWorkbook, readWorkbookSheets, runNamedImport,
  savelendPortfolioFromFileName,
} from '../../src/index.js'
import type { SheetRows } from '../../src/index.js'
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
