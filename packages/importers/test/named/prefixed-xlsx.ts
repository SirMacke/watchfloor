import JSZip from 'jszip'
import type { SheetCell, SheetRows } from '../../src/index.js'

/**
 * Writes a workbook the way the .NET OpenXML SDK does: every SpreadsheetML element carries an `x:` prefix,
 * relationship targets are absolute, parts start with a byte-order mark, strings are shared and a
 * `package/services/metadata/core-properties/*.psmdcp` part replaces docProps/core.xml. ExcelJS cannot load this.
 * Dates are written as serials with a date style; `inline` strings as inline strings. Synthetic data only.
 */
export async function writePrefixedWorkbook(sheets: readonly { name: string, rows: SheetRows }[], opts: { inline?: boolean } = {}): Promise<Uint8Array> {
  const BOM = '﻿'
  const decl = '<?xml version="1.0" encoding="utf-8"?>'
  const X = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const esc = (s: string) => s.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;')
  const strings: string[] = []
  const sharedIndex = (s: string) => {
    let i = strings.indexOf(s)
    if (i < 0) i = strings.push(s) - 1
    return i
  }
  const col = (i: number) => {
    let s = ''
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
    return s
  }
  const cell = (v: SheetCell, ref: string) => {
    if (v === null || v === undefined || v === '') return ''
    if (typeof v === 'number') return `<x:c r="${ref}" s="0"><x:v>${v}</x:v></x:c>`
    if (typeof v === 'boolean') return `<x:c r="${ref}" s="0" t="b"><x:v>${v ? 1 : 0}</x:v></x:c>`
    if (v instanceof Date) return `<x:c r="${ref}" s="1"><x:v>${v.getTime() / 86_400_000 + 25569}</x:v></x:c>`
    if (opts.inline) return `<x:c r="${ref}" t="inlineStr"><x:is><x:t xml:space="preserve">${esc(v)}</x:t></x:is></x:c>`
    return `<x:c r="${ref}" s="0" t="s"><x:v>${sharedIndex(v)}</x:v></x:c>`
  }
  const zip = new JSZip()
  sheets.forEach((sheet, i) => {
    // Rows start at 2 when the first row is empty, as the SDK writes them with explicit `r` attributes.
    const rows = sheet.rows.map((row, r) => `<x:row r="${r + 1}">${row.map((v, c) => cell(v, `${col(c)}${r + 1}`)).join('')}</x:row>`).join('')
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `${BOM}${decl}<x:worksheet xmlns:r="${R}" xmlns:x="${X}"><x:sheetPr><x:outlinePr summaryBelow="1" /></x:sheetPr><x:sheetData>${rows}</x:sheetData></x:worksheet>`)
  })
  zip.file('xl/workbook.xml', `${decl}<x:workbook xmlns:r="${R}" xmlns:x="${X}"><x:workbookPr codeName="ThisWorkbook" /><x:sheets>${
    sheets.map((s, i) => `<x:sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 10}" />`).join('')}</x:sheets><x:definedNames /></x:workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', `${BOM}${decl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
    sheets.map((_, i) => `<Relationship Type="${R}/worksheet" Target="/xl/worksheets/sheet${i + 1}.xml" Id="rId${i + 10}" />`).join('')
  }<Relationship Type="${R}/sharedStrings" Target="/xl/sharedStrings.xml" Id="rId1" /><Relationship Type="${R}/styles" Target="/xl/styles.xml" Id="rId2" /></Relationships>`)
  zip.file('xl/sharedStrings.xml', `${decl}<x:sst xmlns:x="${X}">${strings.map((s) => `<x:si><x:t xml:space="preserve">${esc(s)}</x:t></x:si>`).join('')}</x:sst>`)
  zip.file('xl/styles.xml', `${decl}<x:styleSheet xmlns:x="${X}"><x:numFmts count="1"><x:numFmt numFmtId="164" formatCode="#,####0.0000;(#,####0.0000)" /></x:numFmts>`
    + `<x:cellXfs count="2"><x:xf numFmtId="164" applyNumberFormat="1" /><x:xf numFmtId="22" applyNumberFormat="1" /></x:cellXfs></x:styleSheet>`)
  zip.file('package/services/metadata/core-properties/0000000000000000000000000000000a.psmdcp', `${decl}<coreProperties xmlns="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"><creator>fixture</creator></coreProperties>`)
  zip.file('_rels/.rels', `${BOM}${decl}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="${R}/officeDocument" Target="/xl/workbook.xml" Id="R0000000000000001" /><Relationship Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="/package/services/metadata/core-properties/0000000000000000000000000000000a.psmdcp" Id="R0000000000000002" /></Relationships>`)
  zip.file('[Content_Types].xml', `${BOM}${decl}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" /><Default Extension="psmdcp" ContentType="application/vnd.openxmlformats-package.core-properties+xml" /><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />${
    sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" />`).join('')
  }<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" /><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" /></Types>`)
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }))
}
