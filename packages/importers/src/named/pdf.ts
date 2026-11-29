/**
 * PDF account statements: text extraction (pdf.js through `unpdf`, pure JavaScript, no native code) and the shared
 * row model the bank-statement parsers build on.
 *
 * A page becomes lines (text items on the same baseline, left to right) and each line becomes cells (items that
 * touch). Statement rows are lines that start with a `YYYY-MM-DD` date and end with two Swedish amounts, the
 * transaction amount and the running balance (`-24 999,33`, `27 328,70`, `−9 999,99 kr`, `9000,00kr`). The amounts
 * are taken from the end of the row, never from column positions, so a misaligned column reads the same. When a
 * row comes out as one run of text, an amount whose start is ambiguous (`Bet 12 123,00`) is settled by the running
 * balance.
 */
import { IMPORT_LIMITS, ImportParseError, Money, normalizeText, parseDate, parseDecimal } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import { foldLabel } from './common.js'
import type { Dec, NamedFlowType, TransferHint } from './common.js'

export const PDF_LIMITS = { bytes: 32 * 1024 * 1024, pages: 500, items: 400_000 } as const

export interface PdfCell {
  x: number
  end: number
  text: string
}

export interface PdfLine {
  page: number
  /** 1-based position of the line in the whole document, used as the warning line number. */
  line: number
  y: number
  cells: PdfCell[]
  text: string
}

export interface PdfText {
  pages: PdfLine[][]
}

/** True when the bytes start like a PDF file. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  let i = 0
  while (i < bytes.length && i < 1024 && bytes[i] !== 0x25) i += 1
  return bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d
}

interface RawItem { x: number; y: number; width: number; height: number; str: string }

/** Groups positioned text items into lines and cells. Exposed for tests and for text that did not come from pdf.js. */
export function linesFromItems(pages: readonly (readonly RawItem[])[]): PdfText {
  let counter = 0
  return {
    pages: pages.map((items, pageIndex) => {
      const sorted = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x)
      const rows: RawItem[][] = []
      for (const item of sorted) {
        const tolerance = Math.max(2, Math.min(item.height || 0, 12) * 0.3)
        const row = rows.find((r) => Math.abs(r[0]!.y - item.y) <= tolerance)
        if (row) row.push(item)
        else rows.push([item])
      }
      return rows.map((row) => {
        row.sort((a, b) => a.x - b.x)
        const cells: PdfCell[] = []
        for (const item of row) {
          const text = item.str.replace(/[  ]/gu, ' ')
          const prev = cells.at(-1)
          const size = item.height || 10
          const gap = prev ? item.x - prev.end : Infinity
          if (prev && gap < size * 0.25) {
            prev.text += (gap > size * 0.1 && !prev.text.endsWith(' ') && !text.startsWith(' ') ? ' ' : '') + text
            prev.end = Math.max(prev.end, item.x + item.width)
          } else {
            cells.push({ x: item.x, end: item.x + item.width, text })
          }
        }
        for (const c of cells) c.text = normalizeText(c.text)
        counter += 1
        return { page: pageIndex + 1, line: counter, y: row[0]!.y, cells: cells.filter((c) => c.text), text: cells.map((c) => c.text).filter(Boolean).join(' ') }
      })
    }),
  }
}

/** Extracts the positioned text of every page. Offline; no fonts, scripts or network are loaded. */
export async function readPdfText(bytes: Uint8Array): Promise<PdfText> {
  if (bytes.byteLength > PDF_LIMITS.bytes) throw new ImportParseError(`PDF exceeds ${PDF_LIMITS.bytes / 1024 / 1024} MiB`)
  if (!looksLikePdf(bytes)) throw new ImportParseError('Not a PDF file')
  const { getDocumentProxy } = await import('unpdf')
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>>
  try {
    // pdf.js may detach the buffer it is given: pass a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes), {
      disableFontFace: true, useSystemFonts: false, enableXfa: false, stopAtErrors: false, verbosity: 0,
    })
  } catch (error) {
    const name = (error as { name?: string }).name ?? ''
    if (name === 'PasswordException') throw new ImportParseError('The PDF is password protected; download it without a password')
    throw new ImportParseError('The PDF could not be read')
  }
  try {
    if (pdf.numPages > PDF_LIMITS.pages) throw new ImportParseError(`PDF has more than ${PDF_LIMITS.pages} pages`)
    const pages: RawItem[][] = []
    let total = 0
    for (let p = 1; p <= pdf.numPages; p += 1) {
      const page = await pdf.getPage(p)
      const content = await page.getTextContent()
      const items: RawItem[] = []
      for (const item of content.items) {
        if (!('str' in item)) continue
        const [a, b, , d, e, f] = item.transform as number[]
        // Upright text only; rotated stamps and watermarks are not statement rows.
        if (Math.abs(b ?? 0) > Math.abs(a ?? 1) * 0.1) continue
        items.push({ x: e ?? 0, y: f ?? 0, width: item.width, height: Math.abs(d ?? item.height) || item.height, str: item.str })
      }
      total += items.length
      if (total > PDF_LIMITS.items) throw new ImportParseError('PDF has too much text for a statement')
      pages.push(items)
      page.cleanup()
    }
    return linesFromItems(pages)
  } finally {
    await pdf.loadingTask.destroy()
  }
}

/** All lines in reading order. */
export const allLines = (text: PdfText): PdfLine[] => text.pages.flat()

/** Line texts of the first page, used as the "header row" for format detection. */
export const firstPageLines = (text: PdfText): string[] => (text.pages[0] ?? []).map((l) => l.text)

/** Folded (lower-case ASCII, no spaces or punctuation) text of lines, for layout markers that survive odd kerning. */
export const foldedLines = (header: readonly unknown[]): string[] => header.map((l) => foldLabel(String(l ?? '')))

// ─── Amounts and dates ───────────────────────────────────────────────────────

const NUM = String.raw`[-−–]?\s?(?:\d{1,3}(?: \d{3})+|\d+),\d{2}`
const CURRENCY_SUFFIX = String.raw`(?:\s?(?:kr|sek))?`
const AMOUNT_CELL = new RegExp(`^(${NUM})${CURRENCY_SUFFIX}$`, 'iu')
const TWO_AMOUNTS_CELL = new RegExp(`^(${NUM})${CURRENCY_SUFFIX}\\s+(${NUM})${CURRENCY_SUFFIX}$`, 'iu')
const DATE = /^\d{4}-\d{2}-\d{2}$/u

/** A Swedish amount as printed (`−1 234,50 kr`, `-24 999,33`, `9000,00kr`) → decimal string. */
export function swedishAmount(text: string): string {
  const clean = text.trim().replace(/\s?(?:kr|sek)$/iu, '').replace(/^[−–]/u, '-').replace(/^-\s+/u, '-').replace(/[  ]/gu, ' ')
  return parseDecimal(clean, 'swedish')
}

export const isAmountCell = (text: string) => AMOUNT_CELL.test(text.trim())

export function isoDate(text: string): string | undefined {
  const t = text.trim()
  if (!DATE.test(t)) return undefined
  try {
    return parseDate(t)
  } catch {
    return undefined
  }
}

/**
 * Every way the end of `text` can be read as one amount, longest first (`Swish 3 12 450,00` → `12 450,00`, then
 * `450,00`); the rest of the text is the description. A number never starts with a zero group (`000,00`).
 */
function amountSplits(text: string): { amount: string; rest: string }[] {
  const out: { amount: string; rest: string }[] = []
  const tail = new RegExp(`^(${NUM})${CURRENCY_SUFFIX}$`, 'iu')
  for (let i = 0; i < text.length; i += 1) {
    if (i > 0 && !/\s/u.test(text[i - 1]!)) continue
    const candidate = text.slice(i)
    if (!tail.test(candidate) || /^[-−–]?\s?0\d/u.test(candidate)) continue
    try {
      out.push({ amount: swedishAmount(candidate), rest: text.slice(0, i).trim() })
    } catch { /* not an amount */ }
  }
  return out
}

/** One statement row before the order and the running balance are settled. */
export interface RawRow {
  line: number
  page: number
  dates: string[]
  description: string
  /** Possible amounts, most likely first; more than one only when the row was one run of text. */
  amounts: { amount: string; description: string }[]
  balance: string
}

/**
 * Lines that are statement rows: `dateCount` leading dates, a description (may be empty), the amount and the running
 * balance as the last two amounts. Other lines (headers, footers, page numbers, continuation lines) are ignored.
 */
export function statementRows(lines: readonly PdfLine[], dateCount: 1 | 2, warnings: ImportWarning[]): RawRow[] {
  const rows: RawRow[] = []
  for (const line of lines) {
    const first = line.cells[0]?.text ?? ''
    const leading = /^(\d{4}-\d{2}-\d{2})\b/u.exec(first)
    if (!leading) continue
    try {
      const row = cellRow(line, dateCount) ?? textRow(line, dateCount)
      if (row) rows.push(row)
    } catch (error) {
      if (!(error instanceof ImportParseError)) throw error
      warnings.push({ code: 'invalid-row', line: line.line, message: `Page ${line.page}: ${error.message}` })
    }
  }
  if (rows.length > IMPORT_LIMITS.records) throw new ImportParseError('Statement exceeds the row limit')
  return rows
}

function requireDate(text: string): string {
  const date = isoDate(text)
  if (!date) throw new ImportParseError(`Invalid date "${text.slice(0, 16)}"`)
  return date
}

/** Row from separate cells: date cell(s), description cells, then amount cells at the end. */
function cellRow(line: PdfLine, dateCount: 1 | 2): RawRow | undefined {
  const cells = line.cells.map((c) => c.text)
  const dates: string[] = []
  let i = 0
  while (i < cells.length && dates.length < dateCount && DATE.test(cells[i]!)) dates.push(requireDate(cells[i++]!))
  if (dates.length < 1) return undefined
  const numbers: string[] = []
  let j = cells.length - 1
  for (; j >= i && numbers.length < 2; j -= 1) {
    const cell = cells[j]!
    const two = TWO_AMOUNTS_CELL.exec(cell)
    if (numbers.length === 0 && two) { numbers.unshift(swedishAmount(two[1]!), swedishAmount(two[2]!)); continue }
    if (AMOUNT_CELL.test(cell)) { numbers.unshift(swedishAmount(cell)); continue }
    break
  }
  if (numbers.length < 2) return undefined
  const description = normalizeText(cells.slice(i, j + 1).join(' '))
  return { line: line.line, page: line.page, dates, description, amounts: [{ amount: numbers[0]!, description }], balance: numbers[1]! }
}

/** Row from one run of text (`2025-01-02 Kortköp ICA 1 234,50 12 000,00`). */
function textRow(line: PdfLine, dateCount: 1 | 2): RawRow | undefined {
  let text = line.text
  const dates: string[] = []
  for (let k = 0; k < dateCount; k += 1) {
    const m = /^(\d{4}-\d{2}-\d{2})\s*/u.exec(text)
    if (!m) break
    dates.push(requireDate(m[1]!))
    text = text.slice(m[0].length)
  }
  const balanceMatch = new RegExp(`(?:^|\\s)(${NUM})${CURRENCY_SUFFIX}$`, 'iu').exec(text)
  if (!balanceMatch) return undefined
  // The balance starts after the amount's decimals, so its own start is never ambiguous.
  const before = text.slice(0, balanceMatch.index).trim()
  const balance = swedishAmount(balanceMatch[1]!)
  const splits = amountSplits(before)
  if (!splits.length) return undefined
  return { line: line.line, page: line.page, dates, description: splits[0]!.rest, amounts: splits.map((s) => ({ amount: s.amount, description: normalizeText(s.rest) })), balance }
}

export interface StatementRow {
  line: number
  page: number
  date: string
  /** Second date column (LF: transaction date) when the layout has one. */
  otherDate?: string
  description: string
  amount: string
  balance: string
}

/**
 * Puts rows in chronological order and settles each amount against the running balance. Statements are printed
 * newest or oldest first; the order is taken from the dates, or from the balances when every row has the same date.
 * A row whose balance does not follow from the previous one gives a `balance-break` warning.
 */
export function settleRows(raw: readonly RawRow[], warnings: ImportWarning[], defaultNewestFirst = true): StatementRow[] {
  if (!raw.length) return []
  const score = (rows: readonly RawRow[]) => {
    let hits = 0
    for (let k = 1; k < rows.length; k += 1) {
      const diff = new Money(rows[k]!.balance).minus(rows[k - 1]!.balance)
      if (rows[k]!.amounts.some((a) => diff.eq(a.amount))) hits += 1
    }
    return hits
  }
  const first = raw[0]!.dates[0]!
  const last = raw.at(-1)!.dates[0]!
  const reversed = [...raw].reverse()
  let rows: readonly RawRow[]
  if (first > last) rows = reversed
  else if (first < last) rows = raw
  else {
    const forward = score(raw)
    const backward = score(reversed)
    rows = forward > backward ? raw : backward > forward ? reversed : defaultNewestFirst ? reversed : raw
  }
  const out: StatementRow[] = []
  let previous: Dec | undefined
  for (const row of rows) {
    const balance = new Money(row.balance)
    let pick = row.amounts[0]!
    if (previous) {
      const expected = balance.minus(previous)
      const match = row.amounts.find((a) => expected.eq(a.amount))
      if (match) pick = match
      else warnings.push({ code: 'balance-break', line: row.line, message: `Page ${row.page}: the balance does not follow from the previous row` })
    } else if (row.amounts.length > 1) {
      warnings.push({ code: 'ambiguous-amount', line: row.line, message: `Page ${row.page}: the first row's amount is read as ${pick.amount}; check it` })
    }
    previous = balance
    out.push({
      line: row.line, page: row.page, date: row.dates[0]!, ...(row.dates[1] ? { otherDate: row.dates[1] } : {}),
      description: pick.description, amount: new Money(pick.amount).toFixed(), balance: balance.toFixed(),
    })
  }
  return out
}

// ─── Header fields ───────────────────────────────────────────────────────────

/** The first line whose folded text contains every marker. */
export function findLine(lines: readonly PdfLine[], ...markers: string[]): PdfLine | undefined {
  const folded = markers.map(foldLabel)
  return lines.find((l) => { const f = foldLabel(l.text); return folded.every((m) => f.includes(m)) })
}

/**
 * The value printed after `label` (`Kontonummer: 1234 5678` → `1234 5678`): the rest of the label's cell after a
 * colon, else the next cell on the line. The label is matched without diacritics, spacing or punctuation.
 */
export function valueAfter(lines: readonly PdfLine[], label: string): string | undefined {
  const want = foldLabel(label)
  for (const line of lines) {
    for (let k = 0; k < line.cells.length; k += 1) {
      const cell = line.cells[k]!.text
      const colon = cell.indexOf(':')
      const head = foldLabel(colon >= 0 ? cell.slice(0, colon) : cell)
      if (head !== want) continue
      const after = colon >= 0 ? cell.slice(colon + 1).trim() : ''
      if (after) return after
      const next = line.cells[k + 1]?.text.trim()
      if (next) return next
    }
  }
  return undefined
}

/** The value printed under a column label of a header table (`Konto` → the cell below it). */
export function valueBelow(lines: readonly PdfLine[], label: string): string | undefined {
  const want = foldLabel(label)
  for (let k = 0; k < lines.length - 1; k += 1) {
    const head = lines[k]!.cells.find((c) => foldLabel(c.text) === want)
    if (!head) continue
    const below = lines[k + 1]!
    const centre = (c: PdfCell) => (c.x + c.end) / 2
    const hit = below.cells.find((c) => c.x <= head.end + 2 && c.end >= head.x - 2)
      ?? [...below.cells].sort((a, b) => Math.abs(centre(a) - centre(head)) - Math.abs(centre(b) - centre(head)))[0]
    if (hit) return hit.text
  }
  return undefined
}

export const digitsOnly = (text: string) => text.replace(/\D/gu, '')

/**
 * Splits a row's text cells at a column of the table header above it: `Transaktionstyp | Meddelande` → the type
 * and the message. Dates and amounts are left out. Without a header the whole description is the type.
 */
export function splitAtColumn(
  lines: readonly PdfLine[], row: { line: number; description: string }, headerPrefix: string, column: string,
): { before: string; after: string } {
  const line = lines.find((l) => l.line === row.line)
  const prefix = foldLabel(headerPrefix)
  const header = [...lines].reverse().find((l) => l.line < row.line && foldLabel(l.text).startsWith(prefix))
  const x = header?.cells.find((c) => foldLabel(c.text) === foldLabel(column))?.x
  if (!line || x === undefined) return { before: row.description, after: '' }
  const parts = line.cells.filter((c) => !DATE.test(c.text) && !isAmountCell(c.text))
  const before = normalizeText(parts.filter((c) => c.x < x - 4).map((c) => c.text).join(' '))
  const after = normalizeText(parts.filter((c) => c.x >= x - 4).map((c) => c.text).join(' '))
  return before ? { before, after } : { before: row.description, after: '' }
}

// ─── Swedish bank texts ──────────────────────────────────────────────────────

export interface BankTextFlow {
  flowType: NamedFlowType
  transferHint?: TransferHint
}

/**
 * Flow of a Swedish bank-statement text when the statement has no type column. `savings` accounts (savings
 * accounts take money only from and to the owner's own accounts) treat deposits and withdrawals as transfers.
 * Merchants are left as `payment`; categorisation happens later.
 */
export function swedishBankFlow(
  text: string, amount: string, options: { savings?: boolean; ownNames?: readonly string[] } = {},
): BankTextFlow {
  const t = foldSpaced(text)
  const direction: 'in' | 'out' = new Money(amount).isNegative() ? 'out' : 'in'
  const transfer = (confidence: TransferHint['confidence']): BankTextFlow => ({
    flowType: direction === 'out' ? 'withdrawal' : 'deposit', transferHint: { direction, label: normalizeText(text), confidence },
  })
  if (/^(kapitalisering av )?r(a|ä)nta\b|^rantebetalning|^inlaningsranta|^arets ranta|^rantekapitalisering|^kreditranta/u.test(t)) return { flowType: 'interest' }
  if (/^(aterbetalning|aterbet) (av )?skatt|skatteaterbaring|^skatt\b|preliminarskatt|kallskatt|^skatteverket/u.test(t)) return { flowType: 'tax' }
  if (/^(swish )?(aterbet|aterbetalning|retur|refund)\b/u.test(t) || /^cashback\b/u.test(t)) return { flowType: 'refund' }
  if (/^(avgift|arsavgift|kortavgift|manadsavgift|paminnelseavgift|uttagsavgift)\b/u.test(t)) return { flowType: 'fee' }
  if (/^(egen overforing|overforing mellan egna|overf(oring)? egna|internoverforing)\b/u.test(t)) return transfer('high')
  const own = (options.ownNames ?? []).map(foldSpaced).filter((n) => n.length >= 3)
  if (own.some((n) => ` ${t} `.includes(` ${n} `))) return transfer('high')
  // A savings account moves money only to and from the owner's own accounts (or funds bought from it).
  if (options.savings) return transfer(/^(insattning|uttag|overf(oring)?)\b/u.test(t) ? 'high' : 'medium')
  // An account number (with or without a clearing number) as the whole text, or an account transfer: probably own.
  if (/^overf(oring)?\b/u.test(t) || (/^[\d ]+( [a-z]{1,3})?$/u.test(t) && t.replace(/\D/gu, '').length >= 8)) return transfer('medium')
  return { flowType: 'payment' }
}

/** Lower-case ASCII text with single spaces (diacritics and punctuation removed), for pattern tests. */
export function foldSpaced(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim()
}
