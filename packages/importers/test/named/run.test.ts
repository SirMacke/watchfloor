import { describe, expect, it } from 'vitest'
import {
  ImportParseError, detectNamedFile, exportCoverage, parseEtoroStatement, periodFromFileName, readEtoroWorkbook, readWorkbookSheets, runNamedImport,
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

  it('reads the period an export states from its file name (D-0031)', () => {
    expect(periodFromFileName('account-statement_2025-01-01_2026-11-28_sv-se_0a1b2c.csv'))
      .toEqual({ from: '2025-01-01', to: '2026-11-28', evidence: 'file name' })
    expect(periodFromFileName('C:\\exports\\transaktioner_20240101_20241231_x.csv')).toMatchObject({ from: '2024-01-01', to: '2024-12-31' })
    expect(periodFromFileName('transactions_andra-depa_2023-05-01-2024-04-30.csv')).toMatchObject({ from: '2023-05-01', to: '2024-04-30' })
    expect(periodFromFileName('Aktivitetsrapport_2025 (1).CSV', 'paypal-activity'))
      .toEqual({ from: '2025-01-01', to: '2025-12-31', evidence: 'report year' })
    // A year names a period only for PayPal's yearly report; one date, three dates, a reversed or an impossible pair: nothing.
    expect(periodFromFileName('Aktivitetsrapport_2025.CSV', 'revolut-statement')).toBeUndefined()
    expect(periodFromFileName('statement_2025-01-01.csv')).toBeUndefined()
    expect(periodFromFileName('x_2025-01-01_2025-02-01_2025-03-01.csv')).toBeUndefined()
    expect(periodFromFileName('x_2025-12-31_2025-01-01.csv')).toBeUndefined()
    expect(periodFromFileName('x_2025-02-30_2025-03-31.csv')).toBeUndefined()
    // Wise names the per-currency files of its yearly zip by balance id and currency: the id is not a date, also
    // when its digits could be read as one.
    expect(periodFromFileName('statement_12345678_SEK_2025-01-01_2025-12-31.csv'))
      .toEqual({ from: '2025-01-01', to: '2025-12-31', evidence: 'file name' })
    expect(periodFromFileName('statement_20240115_EUR_2025-01-01_2025-12-31.csv')).toMatchObject({ from: '2025-01-01', to: '2025-12-31' })
    expect(periodFromFileName('statement_2025-01-01_2025-12-31_csv.zip')).toMatchObject({ from: '2025-01-01', to: '2025-12-31' })
    expect(periodFromFileName('export_12345678_20250101_20251231.csv')).toMatchObject({ from: '2025-01-01', to: '2025-12-31' })
    // Mixed separators are no date; three dates without dashes stay unclear.
    expect(periodFromFileName('x_2025-0101_2025-12-31.csv')).toBeUndefined()
    expect(periodFromFileName('x_20240115_20250101_20251231.csv')).toBeUndefined()
  })

  it('Wise: a per-currency file of the yearly zip covers the year its name states, not only the months with rows (D-0031)', async () => {
    const header = fixtureText('wise-SEK.csv').split('\n')[0]!
    // Synthetic: a SEK balance used only between April and June 2025.
    const quiet = [header,
      'CARD-900,05-06-2025,"05-06-2025 12:00:00.000",-40.00,SEK,"Card transaction",,160.00,,,,,,,"Exempel Cafe",,,,,0,,DEBIT,CARD',
      'TRANSFER-800,20-04-2025,"20-04-2025 09:00:00.000",200.00,SEK,"Topped up balance",,200.00,,,,,,,,,,,,0,,CREDIT,MONEY_ADDED',
    ].join('\n') + '\n'
    const bytes = new TextEncoder().encode(quiet)
    // Renamed, the file states nothing: only May lies wholly between its first and last row.
    const renamed = await runNamedImport('wise-statement', [{ fileName: 'wise-sek.csv', bytes }], { asOf: '2026-02-10' })
    expect(renamed.result.warnings).toEqual([])
    expect(renamed.coverage).toEqual([{ accountRef: 'wise', from: '2025-05-01', to: '2025-05-31' }])
    const named = await runNamedImport('wise-statement', [{ fileName: 'statement_12345678_SEK_2025-01-01_2025-12-31.csv', bytes }], { asOf: '2026-02-10' })
    expect(named.coverage).toEqual([{ accountRef: 'wise', from: '2025-01-01', to: '2025-12-31' }])
    // The whole zip: a currency file without rows next to it, and the year before, join into one span.
    const zip = await runNamedImport('wise-statement', [
      { fileName: 'statement_12345678_SEK_2025-01-01_2025-12-31.csv', bytes },
      { fileName: 'statement_12345679_USD_2025-01-01_2025-12-31.csv', bytes: new TextEncoder().encode(header + '\n') },
      { fileName: 'statement_12345678_SEK_2024-01-01_2024-12-31.csv', bytes: new TextEncoder().encode(header + '\n') },
    ], { asOf: '2026-02-10' })
    expect(zip.coverage).toEqual([{ accountRef: 'wise', from: '2024-01-01', to: '2025-12-31' }])
    // Imported during the year, the export cannot list what had not happened yet.
    const early = await runNamedImport('wise-statement', [{ fileName: 'statement_12345678_SEK_2025-01-01_2025-12-31.csv', bytes }], { asOf: '2025-09-15' })
    expect(early.coverage).toEqual([{ accountRef: 'wise', from: '2025-01-01', to: '2025-08-31' }])
  })

  it('export coverage: a stated period counts its months without rows, cut at the import date (D-0031)', () => {
    const mv = (accountRef: string, date: string) => ({ kind: 'movement', accountRef, date, amount: '-1', currency: 'SEK' }) as NamedMovementCandidate
    const fileOf = (...moves: NamedMovementCandidate[]) => ({ candidates: moves, warnings: [] }) as unknown as NamedParseResult
    const period = (from: string, to: string) => ({ from, to, evidence: 'file name' as const })
    // A quiet account: rows only in early 2025, the export runs to late November 2026.
    expect(exportCoverage([fileOf(mv('a', '2025-01-10'), mv('a', '2025-03-02'))], [], { periods: [period('2025-01-01', '2026-11-28')], asOf: '2026-11-29' }))
      .toEqual([{ accountRef: 'a', from: '2025-01-01', to: '2026-10-31' }])
    // A yearly report for the current year lists nothing after the day it was imported.
    expect(exportCoverage([fileOf(mv('a', '2026-02-10'))], [], { periods: [{ from: '2026-01-01', to: '2026-12-31', evidence: 'report year' }], asOf: '2026-11-29' }))
      .toEqual([{ accountRef: 'a', from: '2026-01-01', to: '2026-10-31' }])
    // A file without rows names no account: its period counts for the import's only account, and periods that meet join.
    expect(exportCoverage([fileOf(mv('a', '2024-03-01')), fileOf()], [], { periods: [period('2024-01-01', '2024-12-31'), period('2025-01-01', '2025-12-31')] }))
      .toEqual([{ accountRef: 'a', from: '2024-01-01', to: '2025-12-31' }])
    expect(exportCoverage([fileOf(mv('a', '2024-03-01'), mv('b', '2024-04-01')), fileOf()], [],
      { periods: [period('2024-01-01', '2024-12-31'), period('2025-01-01', '2025-12-31')] }).map((c) => c.to)).toEqual(['2024-12-31', '2024-12-31'])
    // Rows a few days past the stated end still fit; rows far outside mean the name does not describe the file.
    expect(exportCoverage([fileOf(mv('a', '2024-01-03'), mv('a', '2025-01-04'))], [], { periods: [period('2024-01-01', '2024-12-31')] }))
      .toEqual([{ accountRef: 'a', from: '2024-01-01', to: '2024-12-31' }])
    expect(exportCoverage([fileOf(mv('a', '2024-01-03'), mv('a', '2025-03-04'))], [], { periods: [period('2024-01-01', '2024-12-31')] }))
      .toEqual([{ accountRef: 'a', from: '2024-02-01', to: '2025-02-28' }])
    // The running-balance guard still wins.
    expect(exportCoverage([fileOf(mv('a', '2024-03-01'))], [{ code: 'balance-break', message: 'x' }], { periods: [period('2024-01-01', '2024-12-31')] }))
      .toEqual([])
  })

  it('named runs use the stated period: Revolut by file name, PayPal by report year, eToro by its summary', async () => {
    const revolut = await runNamedImport('revolut-statement', [
      file('revolut-SEK.csv', 'account-statement_2025-01-01_2025-06-30_sv-se_0a1b2c.csv'),
      file('revolut-EUR.csv', 'account-statement_2025-01-01_2025-06-30_sv-se_3d4e5f.csv'),
    ], { asOf: '2026-01-15' })
    expect(revolut.coverage).toEqual([
      { accountRef: 'revolut:aktuellt', from: '2025-01-01', to: '2025-06-30' }, { accountRef: 'revolut:sparande', from: '2025-01-01', to: '2025-06-30' },
    ])
    // Without a period in the names, only the rows' own span counts (none of it a whole month here).
    expect((await runNamedImport('revolut-statement', [file('revolut-SEK.csv'), file('revolut-EUR.csv')])).coverage).toEqual([])
    const paypal = await runNamedImport('paypal-activity', [file('paypal-activity.csv', 'Aktivitetsrapport_2025.CSV')], { asOf: '2025-06-15' })
    expect(paypal.coverage).toEqual([{ accountRef: 'paypal', from: '2025-01-01', to: '2025-05-31' }])
    const etoro = await runNamedImport('etoro-statement', [file('etoro-account-statement.xlsx')])
    expect(etoro.coverage).toEqual([{ accountRef: 'etoro', from: '2025-01-01', to: '2025-02-28' }])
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
