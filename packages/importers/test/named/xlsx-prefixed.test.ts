import ExcelJS from 'exceljs'
import { describe, expect, it } from 'vitest'
import { parseEtoroStatement, readEtoroWorkbook, readWorkbookSheets, readWorkbookXml, runNamedImport, XLSX_LIMITS } from '../../src/index.js'
import type { SheetRows } from '../../src/index.js'
import { fixture, fixtureText } from './helpers.js'
import { writePrefixedWorkbook } from './prefixed-xlsx.js'

const sheets = JSON.parse(fixtureText('etoro-statement.json')) as { accountActivity: SheetRows; closedPositions: SheetRows; accountSummary: SheetRows }
const statement = [
  { name: 'Account Summary', rows: sheets.accountSummary },
  { name: 'Closed Positions', rows: sheets.closedPositions },
  { name: 'Account Activity', rows: sheets.accountActivity },
]
const fingerprints = (r: ReturnType<typeof parseEtoroStatement>) => r.candidates.map((c) => c.kind === 'movement' ? c.fingerprint : c.sourceFingerprint)

describe('prefixed SpreadsheetML (OpenXML SDK) workbooks', () => {
  it('is a workbook ExcelJS cannot load (the reported failure)', async () => {
    const bytes = await writePrefixedWorkbook(statement)
    await expect(new ExcelJS.Workbook().xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer)).rejects.toThrow()
  })

  it('reads the eToro statement through the XML fallback, same as the plain workbook', async () => {
    for (const inline of [false, true]) {
      const input = await readEtoroWorkbook(await writePrefixedWorkbook(statement, { inline }))
      expect(input.accountActivity).toEqual(sheets.accountActivity.map(trimRow))
      expect(input.closedPositions?.[1]?.[0]).toBe('1000000001')
      expect(fingerprints(parseEtoroStatement(input))).toEqual(fingerprints(parseEtoroStatement(sheets)))
    }
  })

  it('runs the named eToro import on a prefixed file', async () => {
    const bytes = await writePrefixedWorkbook(statement)
    const prefixed = await runNamedImport('etoro-statement', [{ fileName: 'etoro-account-statement.xlsx', bytes }])
    const plain = await runNamedImport('etoro-statement', [{ fileName: 'etoro-account-statement.xlsx', bytes: fixture('etoro-account-statement.xlsx') }])
    expect(JSON.stringify(prefixed)).toEqual(JSON.stringify(plain))
  })

  it('decodes cell types: shared, inline, entities, booleans, numbers, date serials and gaps', async () => {
    const date = new Date(Date.UTC(2025, 2, 14, 9, 30))
    const bytes = await writePrefixedWorkbook([{ name: 'Types & more', rows: [[], ['A & B <c>', 12.5, true, date, null, 'last']] }])
    const [sheet] = await readWorkbookSheets(bytes)
    expect(sheet).toEqual({ name: 'Types & more', rows: [['A & B <c>', 12.5, true, date, null, 'last']] })
  })

  it('keeps the row limit', async () => {
    const bytes = await writePrefixedWorkbook([{ name: 'S', rows: [['a'], ['b'], ['c']] }])
    await expect(readWorkbookXml(bytes, { ...XLSX_LIMITS, rows: 2 })).rejects.toThrow(/row limit/u)
  })
})

function trimRow(row: SheetRows[number]) {
  const cells = [...row]
  while (cells.length && (cells[cells.length - 1] === null || cells[cells.length - 1] === '')) cells.pop()
  return cells
}
