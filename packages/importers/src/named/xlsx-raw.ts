import JSZip from 'jszip'
import { ImportParseError } from '../shared.js'
import type { SheetCell } from './etoro.js'

/**
 * A minimal, namespace-agnostic SpreadsheetML reader used when ExcelJS cannot load a workbook.
 *
 * Some generators (the .NET OpenXML SDK among them) write every element with a namespace prefix
 * (`<x:workbook xmlns:x="…/spreadsheetml/2006/main">`), absolute relationship targets (`/xl/workbook.xml`)
 * and a byte-order mark before the XML declaration. ExcelJS only matches unprefixed element names and fails
 * on such files. This reader matches elements by local name, so prefixed and unprefixed parts both read.
 * It reads cell values only: shared and inline strings, numbers, booleans, ISO dates and date-formatted serials.
 */

export interface RawSheet {
  name: string
  rows: SheetCell[][]
}

export interface RawLimits {
  rows: number
  columns: number
}

const MAIN_DOC = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument'

/** `<name …>` or `<p:name …>`: an element opening tag by local name. */
const open = (local: string) => `<(?:[A-Za-z_][\\w.-]*:)?${local}(?=[\\s/>])`
const close = (local: string) => `</(?:[A-Za-z_][\\w.-]*:)?${local}\\s*>`

/** All elements with this local name: attributes and inner XML (empty for self-closing ones). */
function elements(xml: string, local: string): { attrs: string, inner: string }[] {
  const re = new RegExp(`${open(local)}([^>]*?)(?:/>|>([\\s\\S]*?)${close(local)})`, 'gu')
  const out: { attrs: string, inner: string }[] = []
  for (const m of xml.matchAll(re)) out.push({ attrs: m[1] ?? '', inner: m[2] ?? '' })
  return out
}

/** One attribute by local name (`r:id` matches `id` only when asked for with its prefix stripped). */
const attrPatterns = new Map<string, RegExp>()
function attr(attrs: string, local: string): string | undefined {
  let re = attrPatterns.get(local)
  if (!re) attrPatterns.set(local, re = new RegExp(`(?:^|\\s)(?:[A-Za-z_][\\w.-]*:)?${local}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'u'))
  const m = re.exec(attrs)
  return m ? decodeXml(m[2] ?? m[3] ?? '') : undefined
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/giu, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()]!
  })
}

/** OOXML escapes control characters in strings as `_xHHHH_`. */
const decodeOoxml = (text: string) => text.replace(/_x([0-9a-f]{4})_/giu, (_, h: string) => String.fromCharCode(parseInt(h, 16)))

/** The text of a string item (`<si>` or `<is>`): all `<t>` runs, phonetic runs (`<rPh>`) left out. */
function stringItem(inner: string): string {
  const withoutPhonetic = inner.replace(new RegExp(`${open('rPh')}[\\s\\S]*?${close('rPh')}`, 'gu'), '')
  return elements(withoutPhonetic, 't').map((t) => decodeOoxml(decodeXml(t.inner))).join('')
}

/** Resolves a relationship target against the part that owns the relationship. Absolute targets start at the root. */
function resolveTarget(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1)
  const parts = base.split('/').slice(0, -1)
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop()
    else if (seg !== '.' && seg !== '') parts.push(seg)
  }
  return parts.join('/')
}

const relsPathFor = (part: string) => {
  const i = part.lastIndexOf('/')
  return `${part.slice(0, i + 1)}_rels/${part.slice(i + 1)}.rels`
}

/** Finds a zip entry by path, case-insensitively (some writers differ in case from their own rels). */
function entry(zip: JSZip, path: string): JSZip.JSZipObject | null {
  const direct = zip.file(path)
  if (direct) return direct
  const lower = path.toLowerCase()
  const name = Object.keys(zip.files).find((n) => n.toLowerCase() === lower)
  return name ? zip.file(name) : null
}

async function text(zip: JSZip, path: string): Promise<string | undefined> {
  const file = entry(zip, path)
  return file ? (await file.async('string')).replace(/^﻿/u, '') : undefined
}

async function relationships(zip: JSZip, part: string): Promise<{ id: string, type: string, target: string }[]> {
  const xml = await text(zip, relsPathFor(part))
  if (!xml) return []
  return elements(xml, 'Relationship').map((r) => ({
    id: attr(r.attrs, 'Id') ?? '', type: attr(r.attrs, 'Type') ?? '', target: resolveTarget(part, attr(r.attrs, 'Target') ?? ''),
  }))
}

/** Built-in number formats that display dates or times (ECMA-376 §18.8.30). */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57])

/** True when a custom format code shows a date or time: d, m, y, h or s outside quotes, brackets and escapes. */
function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/gu, '').replace(/\\./gu, '').replace(/\[[^\]]*\]/gu, '')
  return /[dmyhs]/iu.test(bare) && !/^[#0.,%\s;()-]*$/u.test(bare)
}

/** Per cell style index: whether its number format is a date. */
function dateStyles(stylesXml: string | undefined): boolean[] {
  if (!stylesXml) return []
  const custom = new Map<number, string>()
  for (const f of elements(stylesXml, 'numFmt')) custom.set(Number(attr(f.attrs, 'numFmtId')), attr(f.attrs, 'formatCode') ?? '')
  const cellXfs = elements(stylesXml, 'cellXfs')[0]
  if (!cellXfs) return []
  return elements(cellXfs.inner, 'xf').map((xf) => {
    const id = Number(attr(xf.attrs, 'numFmtId') ?? 0)
    const code = custom.get(id)
    return code !== undefined ? isDateFormat(code) : BUILTIN_DATE_FORMATS.has(id)
  })
}

/** Excel serial date to a UTC Date (wall-clock time, as ExcelJS returns it). */
function serialToDate(serial: number, date1904: boolean): Date {
  const days = date1904 ? serial + 1462 : serial
  // 1900 system: serial 1 = 1900-01-01, with the fictitious 1900-02-29 at serial 60.
  const epochDays = days < 61 && !date1904 ? days - 25568 : days - 25569
  return new Date(Math.round(epochDays * 86_400_000))
}

/** Column index (0-based) from a cell reference such as `AB12`. */
function columnIndex(ref: string): number | undefined {
  const m = /^([A-Z]+)\d*$/iu.exec(ref)
  if (!m) return undefined
  let n = 0
  for (const ch of m[1]!.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

/** Reads every worksheet of an xlsx package at the XML level. Throws `ImportParseError` when the package is not a workbook. */
export async function readWorkbookXml(bytes: Uint8Array, limits: RawLimits): Promise<RawSheet[]> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new ImportParseError('The workbook could not be read')
  }
  const rootRels = await relationships(zip, '')
  const workbookPath = rootRels.find((r) => r.type === MAIN_DOC)?.target ?? 'xl/workbook.xml'
  const workbookXml = await text(zip, workbookPath)
  if (!workbookXml || !elements(workbookXml, 'workbook').length) throw new ImportParseError('The workbook could not be read')

  const rels = await relationships(zip, workbookPath)
  const relOf = (type: string) => rels.find((r) => r.type.endsWith(`/${type}`))
  const sharedXml = await text(zip, relOf('sharedStrings')?.target ?? resolveTarget(workbookPath, 'sharedStrings.xml'))
  const shared = sharedXml ? elements(sharedXml, 'si').map((si) => stringItem(si.inner)) : []
  const isDate = dateStyles(await text(zip, relOf('styles')?.target ?? resolveTarget(workbookPath, 'styles.xml')))
  const pr = elements(workbookXml, 'workbookPr')[0]
  const date1904 = ['1', 'true'].includes(pr ? attr(pr.attrs, 'date1904') ?? '' : '')

  const sheetsEl = elements(workbookXml, 'sheets')[0]
  const declared = sheetsEl ? elements(sheetsEl.inner, 'sheet') : []
  let total = 0
  const out: RawSheet[] = []
  for (const [i, sheet] of declared.entries()) {
    const name = attr(sheet.attrs, 'name') ?? `Sheet${i + 1}`
    const rid = attr(sheet.attrs, 'id')
    const path = rels.find((r) => r.id === rid)?.target ?? resolveTarget(workbookPath, `worksheets/sheet${i + 1}.xml`)
    const xml = await text(zip, path)
    if (!xml) continue
    const data = elements(xml, 'sheetData')[0]?.inner ?? ''
    const rows: SheetCell[][] = []
    for (const row of elements(data, 'row')) {
      total += 1
      if (total > limits.rows) throw new ImportParseError('Workbook exceeds the row limit')
      const r = Number(attr(row.attrs, 'r'))
      const index = Number.isInteger(r) && r > 0 ? r - 1 : rows.length
      if (index >= limits.rows) throw new ImportParseError('Workbook exceeds the row limit')
      while (rows.length < index) rows.push([])
      const cells: SheetCell[] = []
      for (const c of elements(row.inner, 'c')) {
        const col = columnIndex(attr(c.attrs, 'r') ?? '') ?? cells.length
        if (col >= limits.columns) continue
        while (cells.length < col) cells.push(null)
        cells[col] = cellValue(c, shared, isDate, date1904)
      }
      while (cells.length && (cells[cells.length - 1] === null || cells[cells.length - 1] === '')) cells.pop()
      rows[index] = cells
    }
    while (rows.length && rows[0]!.length === 0) rows.shift()
    out.push({ name, rows })
  }
  return out
}

function cellValue(c: { attrs: string, inner: string }, shared: string[], isDate: boolean[], date1904: boolean): SheetCell {
  const type = attr(c.attrs, 't') ?? 'n'
  if (type === 'inlineStr') {
    const is = elements(c.inner, 'is')[0]
    return is ? stringItem(is.inner) : null
  }
  const v = elements(c.inner, 'v')[0]
  if (!v) return null
  const raw = decodeXml(v.inner)
  switch (type) {
    case 's': return shared[Number(raw)] ?? null
    case 'str': return decodeOoxml(raw)
    case 'b': return raw === '1' || raw === 'true'
    case 'e': return null
    case 'd': {
      const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/u.test(raw) ? raw : `${raw}${raw.includes('T') ? '' : 'T00:00:00'}Z`)
      return Number.isNaN(d.getTime()) ? raw : d
    }
    default: {
      const n = Number(raw)
      if (!Number.isFinite(n) || raw.trim() === '') return raw
      return isDate[Number(attr(c.attrs, 's') ?? 0)] ? serialToDate(n, date1904) : n
    }
  }
}
