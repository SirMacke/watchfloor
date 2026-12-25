import { parse } from 'csv-parse/sync'
import {
  IMPORT_LIMITS, ImportParseError, Money, ZERO, decodeImport, normalizeText,
  parseCurrency, parseDate, parseDecimal, plainNumber, stableFingerprint,
} from './shared.js'
import type {
  CsvEncoding, DateFormat, FlowTypeHint, ImportWarning, MovementCandidate,
  NumberFormat, ObservationCandidate, ParseResult,
} from './shared.js'

type Column = number | string
type Delimiter = ',' | ';' | '\t' | '|'

export type CsvColumns = {
  date: Column
  currency?: Column
  description?: Column
  balance?: Column
  counterparty?: Column
} & ({ amount: Column; debit?: never; credit?: never }
  | { amount?: never; debit: Column; credit: Column })

export interface CsvConfig {
  accountRef: string
  columns: CsvColumns
  delimiter?: Delimiter | 'auto'
  encoding?: CsvEncoding
  /** One-based nonempty CSV record number. Use false for headerless files. */
  headerRow?: number | false
  dateFormat?: DateFormat
  numberFormat?: NumberFormat
  defaultCurrency?: string
  /** `outflow-positive` inverts imported movements. Balance signs remain as supplied. */
  signConvention?: 'inflow-positive' | 'outflow-positive'
  /** Decides which row gives a day's closing balance, unless the dates clearly run the other way. */
  rowOrder?: 'oldest-first' | 'newest-first'
  flowTypeHint?: FlowTypeHint
}

export interface CsvPreview {
  delimiter: Delimiter
  rows: number
  movementRows: number
  balanceRows: number
  dateRange: { from: string; to: string } | null
  totals: { currency: string; net: string; inflows: string; outflows: string }[]
  duplicates: { firstLine: number; line: number; fingerprint: string }[]
}

export interface CsvParseResult extends ParseResult {
  parserId: 'generic-csv'
  preview: CsvPreview
}

interface CsvRecord {
  record: string[]
  info: { lines: number }
}

function readRows(text: string, delimiter: Delimiter, to: number): CsvRecord[] {
  return parse(text, {
    delimiter,
    info: true,
    relax_column_count: true,
    skip_empty_lines: true,
    trim: true,
    max_record_size: IMPORT_LIMITS.recordLength,
    to,
  }) as unknown as CsvRecord[]
}

function resolveColumn(column: Column, headers: string[]): number {
  if (typeof column === 'number') {
    if (!Number.isSafeInteger(column) || column < 0 || (headers.length > 0 && column >= headers.length)) {
      throw new ImportParseError('Mapped column index is out of range')
    }
    return column
  }
  const name = normalizeText(column)
  const index = headers.indexOf(name)
  if (index < 0) throw new ImportParseError(`Mapped header is missing: ${name}`)
  if (headers.lastIndexOf(name) !== index) throw new ImportParseError(`Mapped header is ambiguous: ${name}`)
  return index
}

function detectDelimiter(text: string, headerRow: number, columns: Column[]): Delimiter {
  const delimiters = [',', ';', '\t', '|'] as const
  const choices = delimiters.flatMap((delimiter) => {
    try {
      const rows = readRows(text, delimiter, headerRow + 20)
      const header = headerRow === 0 ? [] : rows[headerRow - 1]?.record.map(normalizeText) ?? []
      const width = header.length || rows[0]?.record.length || 0
      if (width < 2 || columns.some((column) => resolveColumn(column, header) >= width)) return []
      const consistentRows = rows.slice(headerRow).filter(({ record }) => record.length === width).length
      return [{ delimiter, consistentRows }]
    } catch {
      return []
    }
  })
  choices.sort((a, b) => b.consistentRows - a.consistentRows)
  const first = choices[0]
  if (!first || first.consistentRows === choices[1]?.consistentRows) {
    throw new ImportParseError('Could not detect an unambiguous CSV delimiter. Specify it in the mapping')
  }
  return first.delimiter
}

/** Dot decimals with comma thousands in correct groups: `4,500`, `1,234.56`, `1,234,567`. */
const commaThousands = /^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/u
/** One comma or dot before exactly three digits: thousands to one bank, three decimals to another. */
const unclear = /^[+-]?[1-9]\d{0,2}[,.]\d{3}$/u
/** Two or more dot groups can only be thousands: `1.234.567`. */
const dotThousands = /^[+-]?[1-9]\d{0,2}(?:\.\d{3}){2,}$/u

type DecimalMark = ',' | '.'

/**
 * The decimal marks that the clear numbers of a file show: `-900,00` and `1.234.567` show a comma, `89.90` and
 * `1,234.56` a dot.
 */
function decimalMarks(numbers: Iterable<string>): Set<DecimalMark> {
  const marks = new Set<DecimalMark>()
  for (const value of numbers) {
    const text = plainNumber(value)
    if (unclear.test(text)) continue
    if (commaThousands.test(text) || /^[+-]?\d+\.\d+$/u.test(text)) marks.add('.')
    else if (dotThousands.test(text) || /^[+-]?\d[\d .]*,\d+$/u.test(text)) marks.add(',')
  }
  return marks
}

/** `parseDecimal` for a file of unknown origin. `marks` is what the rest of the file shows, for `auto`. */
function csvDecimal(value: string, format: NumberFormat, marks: ReadonlySet<DecimalMark>): string {
  const text = plainNumber(value)
  if (format === 'auto' && unclear.test(text)) {
    // A bare `1.234` with nothing against it stays 1.234. A comma is never guessed.
    const mark = marks.size === 1 ? [...marks][0] : marks.size === 0 && text.includes('.') ? '.' : undefined
    if (!mark) {
      throw new ImportParseError('Unclear number: thousands or decimals? Choose number format 1234.56 if 4,500 means 4500, or 1 234,56 if it means 4.5')
    }
    return csvDecimal(text, mark === '.' ? 'decimal-dot' : 'swedish', marks)
  }
  if (format === 'auto' && dotThousands.test(text)) return parseDecimal(text, 'swedish')
  if (format !== 'swedish' && commaThousands.test(text)) return parseDecimal(text.replaceAll(',', ''), 'decimal-dot')
  return parseDecimal(text, format)
}

function movementAmount(
  get: (column: keyof CsvColumns) => string, config: CsvConfig, decimal: (text: string) => string,
): string {
  const amount = (text: string) => new Money(decimal(text))
  let value: ReturnType<typeof amount>
  if (config.columns.amount !== undefined) {
    value = amount(get('amount'))
  } else {
    const debitText = get('debit')
    const creditText = get('credit')
    if (!debitText && !creditText) throw new ImportParseError('Debit and credit are both empty')
    const debit = debitText ? amount(debitText) : ZERO
    const credit = creditText ? amount(creditText) : ZERO
    if (debit.lt(0) || credit.lt(0)) throw new ImportParseError('Debit and credit require nonnegative magnitudes')
    if (!debit.isZero() && !credit.isZero()) throw new ImportParseError('Debit and credit are both nonzero')
    value = credit.minus(debit)
  }
  return (config.signConvention === 'outflow-positive' ? value.negated() : value).toFixed()
}

interface DayBalance {
  date: string
  currency: string
  /** The day's first and last balance in the file; undefined when it cannot be read. */
  first?: string
  last?: string
}

/** One currency's days, and how often the date moves forward and back from one row to the next. */
interface CurrencyDays {
  days: DayBalance[]
  lastDate: string
  up: number
  down: number
}

type RowOrder = NonNullable<CsvConfig['rowOrder']>

/**
 * Which of a day's balances is its closing balance. The dates decide when they run one way only; the chosen order
 * decides when they cannot tell. A currency with one day has no direction of its own and goes by the whole file.
 * A warning is given only where the order changes a balance.
 */
function closingOrder(
  own: CurrencyDays, all: Iterable<CurrencyDays>, chosen: RowOrder, warnings: ImportWarning[],
): RowOrder {
  let { up, down } = own
  if (up + down === 0) for (const other of all) { up += other.up; down += other.down }
  const [against, along] = chosen === 'oldest-first' ? [down, up] : [up, down]
  if (against === 0 || against < along || own.days.every((day) => day.first === day.last)) return chosen
  const other: RowOrder = chosen === 'oldest-first' ? 'newest-first' : 'oldest-first'
  const [runs, says] = [other, chosen].map((order) => order.replace('-', ' '))
  const currency = own.days[0]!.currency
  // First in the list: the preview shows only the first few warnings.
  warnings.unshift({ code: 'row-order', message: along === 0
    ? `The rows run ${runs}, not ${says}. Each day's closing balance in ${currency} was taken in that order`
    : `Half or more of the rows run ${runs}, but the row order says ${says}. Check it: it decides each day's closing balance in ${currency}` })
  return along === 0 ? other : chosen
}

export function parseCsv(input: Uint8Array | string, config: CsvConfig): CsvParseResult {
  const text = decodeImport(input, config.encoding ?? 'utf-8')
  const accountRef = config.accountRef.trim().normalize('NFC')
  if (!accountRef) throw new ImportParseError('An account reference is required')
  const headerRow = config.headerRow === false ? 0 : (config.headerRow ?? 1)
  if (!Number.isSafeInteger(headerRow) || headerRow < (config.headerRow === false ? 0 : 1) || headerRow > 1_000) {
    throw new ImportParseError('Header row must be between 1 and 1000, or false')
  }
  const defaultCurrency = config.defaultCurrency === undefined ? undefined : parseCurrency(config.defaultCurrency)
  if (config.columns.currency === undefined && !defaultCurrency) {
    throw new ImportParseError('Map a currency column or supply a default currency')
  }

  const entries = Object.entries(config.columns).filter((entry): entry is [keyof CsvColumns, Column] => entry[1] !== undefined)
  const delimiter = config.delimiter === undefined || config.delimiter === 'auto'
    ? detectDelimiter(text, headerRow, entries.map(([, column]) => column)) : config.delimiter
  let records: CsvRecord[]
  try {
    records = readRows(text, delimiter, IMPORT_LIMITS.records + 1)
  } catch (error) {
    const line = (error as { lines?: number }).lines
    throw new ImportParseError('Invalid CSV quoting or record exceeds the length limit', line)
  }
  if (records.length > IMPORT_LIMITS.records) throw new ImportParseError('CSV exceeds the record limit')
  if (headerRow > records.length) throw new ImportParseError('CSV header row is missing')
  const headers = records[headerRow - 1]?.record.map(normalizeText) ?? []
  const indices = new Map(entries.map(([field, column]) => [field, resolveColumn(column, headers)]))
  const requiredWidth = Math.max(...indices.values()) + 1
  const dataRows = records.slice(headerRow)
  const warnings: ImportWarning[] = []
  const movements: MovementCandidate[] = []
  const balances = new Map<string, DayBalance>()
  const totals = new Map<string, { inflows: typeof ZERO; outflows: typeof ZERO }>()
  const occurrences = new Map<string, { count: number; firstLine: number }>()
  const duplicates: CsvPreview['duplicates'] = []
  let dateRange: CsvPreview['dateRange'] = null
  const currencies = new Map<string, CurrencyDays>()
  const fits = (record: string[]) => record.length >= requiredWidth && (headers.length === 0 || record.length === headers.length)
  const numberFormat = config.numberFormat ?? 'auto'
  const numberColumns = (['amount', 'debit', 'credit', 'balance'] as const).flatMap((field) => indices.get(field) ?? [])
  const marks = decimalMarks(numberFormat === 'auto'
    ? dataRows.flatMap(({ record }) => fits(record) ? numberColumns.map((index) => record[index] ?? '') : []) : [])
  const decimal = (value: string) => csvDecimal(value, numberFormat, marks)

  for (const { record, info: { lines: line } } of dataRows) {
    if (!fits(record)) {
      warnings.push({ code: 'column-count', line, message: 'Unexpected number of columns. Row skipped' })
      continue
    }
    const get = (field: keyof CsvColumns) => record[indices.get(field) ?? -1]?.trim() ?? ''
    let date: string
    let currency: string
    try {
      date = parseDate(get('date'), config.dateFormat)
      currency = parseCurrency(get('currency') || defaultCurrency || '')
    } catch (error) {
      warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
      continue
    }

    if (indices.has('balance')) {
      const key = `${date}/${currency}`
      const balance = get('balance')
      let amount: string | undefined
      try {
        if (balance) amount = decimal(balance)
      } catch (error) {
        warnings.push({ code: 'invalid-balance', line, message: (error as Error).message })
      }
      const own = currencies.get(currency) ?? { days: [], lastDate: date, up: 0, down: 0 }
      currencies.set(currency, own)
      const day = balances.get(key)
      if (day) day.last = amount
      else {
        const opened: DayBalance = { date, currency, first: amount, last: amount }
        balances.set(key, opened)
        own.days.push(opened)
      }
      if (date > own.lastDate) own.up += 1
      if (date < own.lastDate) own.down += 1
      own.lastDate = date
    }

    let amount: string
    try {
      amount = movementAmount(get, config, decimal)
    } catch (error) {
      warnings.push({ code: 'invalid-amount', line, message: (error as Error).message })
      continue
    }
    const description = get('description').normalize('NFC')
    const counterparty = get('counterparty').normalize('NFC') || undefined
    const fields = ['movement', accountRef, date, amount, currency, description, counterparty ?? null]
    const base = stableFingerprint(fields)
    const occurrence = occurrences.get(base) ?? { count: 0, firstLine: line }
    const fingerprint = occurrence.count === 0 ? base : stableFingerprint(fields, occurrence.count)
    if (occurrence.count > 0) duplicates.push({ firstLine: occurrence.firstLine, line, fingerprint })
    occurrence.count += 1
    occurrences.set(base, occurrence)
    movements.push({
      kind: 'movement', accountRef, date, amount, currency, description, counterparty,
      flowTypeHint: config.flowTypeHint, fingerprint,
    })

    const value = new Money(amount)
    const total = totals.get(currency) ?? { inflows: ZERO, outflows: ZERO }
    if (value.lt(0)) total.outflows = total.outflows.minus(value)
    else total.inflows = total.inflows.plus(value)
    totals.set(currency, total)
    if (!dateRange) dateRange = { from: date, to: date }
    if (date < dateRange.from) dateRange.from = date
    if (date > dateRange.to) dateRange.to = date
  }

  const observations: ObservationCandidate[] = []
  const orders = new Map([...currencies].map(([currency, own]) =>
    [currency, closingOrder(own, currencies.values(), config.rowOrder ?? 'oldest-first', warnings)]))
  for (const { date, currency, first, last } of balances.values()) {
    const amount = orders.get(currency) === 'newest-first' ? first : last
    if (amount === undefined) continue
    observations.push({
      kind: 'observation', accountRef, scope: 'pocket', effectiveDate: date, unit: currency, amount,
      sourceFingerprint: stableFingerprint(['observation', accountRef, 'pocket', date, currency, amount]),
    })
    if (!dateRange) dateRange = { from: date, to: date }
    if (date < dateRange.from) dateRange.from = date
    if (date > dateRange.to) dateRange.to = date
  }
  return {
    parserId: 'generic-csv', parserVersion: '2', candidates: [...movements, ...observations], warnings,
    preview: {
      delimiter, rows: dataRows.length, movementRows: movements.length, balanceRows: observations.length,
      dateRange, duplicates,
      totals: [...totals.keys()].sort().map((currency) => {
        const { inflows, outflows } = totals.get(currency)!
        return { currency, net: inflows.minus(outflows).toFixed(), inflows: inflows.toFixed(), outflows: outflows.toFixed() }
      }),
    },
  }
}
