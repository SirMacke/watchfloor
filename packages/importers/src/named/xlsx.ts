import ExcelJS from 'exceljs'
import { ImportParseError } from '../shared.js'
import { readWorkbookXml } from './xlsx-raw.js'
import { etoroActivityParser, etoroClosedPositionsParser } from './etoro.js'
import type { EtoroInput, SheetCell } from './etoro.js'

/** Upper bounds for workbook reads. The xlsx is a zip, so the uncompressed size is bounded by rows and cells. */
export const XLSX_LIMITS = { bytes: 32 * 1024 * 1024, rows: 200_000, columns: 64 } as const

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]

/** True when the bytes start like a zip container (xlsx, also docx or a statement zip). */
export function looksLikeXlsx(bytes: Uint8Array): boolean {
  return ZIP_MAGIC.every((b, i) => bytes[i] === b)
}

/** One worksheet as plain rows (first row = header), cells as the eToro parser expects them. */
export interface WorkbookSheet {
  name: string
  rows: SheetCell[][]
}

/** Converts an ExcelJS cell value to a plain cell: rich text and hyperlinks become text, formulas their result. */
export function plainCell(value: ExcelJS.CellValue): SheetCell {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) return value
  if (typeof value === 'object') {
    if ('richText' in value && Array.isArray(value.richText)) return value.richText.map((r) => r.text).join('')
    if ('result' in value) return plainCell((value as { result?: ExcelJS.CellValue }).result ?? null)
    if ('text' in value && typeof (value as { text?: unknown }).text === 'string') return (value as { text: string }).text
    if ('error' in value) return null
  }
  return String(value)
}

/** Reads every worksheet of an xlsx file into rows. Offline and bounded by `XLSX_LIMITS`. */
export async function readWorkbookSheets(bytes: Uint8Array): Promise<WorkbookSheet[]> {
  if (bytes.byteLength > XLSX_LIMITS.bytes) throw new ImportParseError(`Workbook exceeds ${XLSX_LIMITS.bytes / 1024 / 1024} MiB`)
  if (!looksLikeXlsx(bytes)) throw new ImportParseError('Not an xlsx workbook')
  const workbook = new ExcelJS.Workbook()
  try {
    await workbook.xlsx.load(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) as unknown as ArrayBuffer)
  } catch {
    // ExcelJS fails on prefixed SpreadsheetML (`<x:workbook>`, written by the .NET OpenXML SDK): read the XML directly.
    return readWorkbookXml(bytes, XLSX_LIMITS)
  }
  if (workbook.worksheets.length === 0) return readWorkbookXml(bytes, XLSX_LIMITS)
  let total = 0
  return workbook.worksheets.map((sheet) => {
    const rows: SheetCell[][] = []
    const width = Math.min(sheet.columnCount, XLSX_LIMITS.columns)
    sheet.eachRow({ includeEmpty: true }, (row) => {
      total += 1
      if (total > XLSX_LIMITS.rows) throw new ImportParseError('Workbook exceeds the row limit')
      const cells: SheetCell[] = []
      for (let c = 1; c <= width; c += 1) cells.push(plainCell(row.getCell(c).value))
      while (cells.length && (cells[cells.length - 1] === null || cells[cells.length - 1] === '')) cells.pop()
      rows.push(cells)
    })
    // Leading empty rows would hide the header from the parsers.
    while (rows.length && rows[0]!.length === 0) rows.shift()
    return { name: sheet.name, rows }
  })
}

const byName = (sheets: readonly WorkbookSheet[], pattern: RegExp) => sheets.find((s) => pattern.test(s.name.trim()))

/**
 * Extracts the sheets `parseEtoroStatement` expects from an eToro account statement workbook
 * (`etoro-account-statement-<from>-<to>.xlsx`): Account Activity (required), Closed Positions and
 * Account Summary. Sheets are found by name, else by their header row.
 */
export async function readEtoroWorkbook(bytes: Uint8Array): Promise<EtoroInput> {
  return etoroInputFromSheets(await readWorkbookSheets(bytes))
}

export function etoroInputFromSheets(sheets: readonly WorkbookSheet[]): EtoroInput {
  const activity = byName(sheets, /^account activity$/iu)
    ?? sheets.find((s) => s.rows[0] && etoroActivityParser.detect(s.rows[0]))
  if (!activity) throw new ImportParseError('No Account Activity sheet in the workbook')
  const closed = byName(sheets, /^closed positions$/iu)
    ?? sheets.find((s) => s.rows[0] && etoroClosedPositionsParser.detect(s.rows[0]))
  const summary = byName(sheets, /^account summary$/iu)
  return {
    accountActivity: activity.rows,
    ...(closed ? { closedPositions: closed.rows } : {}),
    ...(summary ? { accountSummary: summary.rows } : {}),
  }
}

/** Writes sheets to an xlsx file. Used to build synthetic fixtures; dates in cells stay as given. */
export async function writeWorkbook(sheets: readonly WorkbookSheet[], created = new Date(Date.UTC(2025, 0, 1))): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'Watchfloor fixture'
  workbook.created = created
  workbook.modified = created
  for (const sheet of sheets) {
    const ws = workbook.addWorksheet(sheet.name)
    for (const row of sheet.rows) ws.addRow(row.map((c) => (c === undefined ? null : c)))
  }
  return new Uint8Array(await workbook.xlsx.writeBuffer())
}
