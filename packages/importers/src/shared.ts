import { createHash } from 'node:crypto'
import { Decimal } from 'decimal.js'
import iconv from 'iconv-lite'

export type FlowTypeHint = 'income' | 'spending' | 'transfer' | 'investment_reallocation'
  | 'debt_principal' | 'interest' | 'fee' | 'tax' | 'dividend' | 'refund'

type ObservationValue = { amount: string; quantity?: never } | { quantity: string; amount?: never }

export type ObservationCandidate = ObservationValue & {
  kind: 'observation'
  accountRef: string
  scope: 'account_total' | 'pocket' | 'position'
  effectiveDate: string
  unit: string
  sourceFingerprint: string
}

export interface MovementCandidate {
  kind: 'movement'
  accountRef: string
  date: string
  amount: string
  currency: string
  description: string
  counterparty?: string
  flowTypeHint?: FlowTypeHint
  fingerprint: string
}

export type ImportCandidate = ObservationCandidate | MovementCandidate

export interface ImportWarning {
  code: string
  message: string
  line?: number
}

export interface ParseResult {
  parserId: string
  parserVersion: string
  candidates: ImportCandidate[]
  warnings: ImportWarning[]
}

export const IMPORT_LIMITS = {
  bytes: 8 * 1024 * 1024,
  sieBytes: 64 * 1024 * 1024,
  sieLines: 2_000_000,
  recordLength: 64 * 1024,
  records: 100_000,
  decimalDigits: 40,
} as const

export class ImportParseError extends Error {
  constructor(message: string, readonly line?: number) {
    super(line === undefined ? message : `Line ${line}: ${message}`)
    this.name = 'ImportParseError'
  }
}

export function normalizeText(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ')
}

/** Pass canonical dates, amounts and units. Count equal field tuples from zero in each file. */
export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function stableFingerprint(fields: readonly (string | null)[], ordinal = 0): string {
  if (!Number.isSafeInteger(ordinal) || ordinal < 0) throw new RangeError('Invalid fingerprint ordinal')
  const normalized = fields.map((field) => field === null ? field : normalizeText(field))
  return createHash('sha256').update(JSON.stringify([normalized, ordinal])).digest('hex')
}

export type CsvEncoding = 'utf-8' | 'latin1' | 'cp1252'

export function decodeImport(
  input: Uint8Array | string, encoding: CsvEncoding | 'cp437', maxBytes: number = IMPORT_LIMITS.bytes,
): string {
  const size = typeof input === 'string' ? Buffer.byteLength(input) : input.byteLength
  if (size > maxBytes) throw new ImportParseError(`File exceeds the ${maxBytes / 1024 / 1024} MiB import limit`)
  let text: string
  try {
    text = typeof input === 'string' ? input : encoding === 'utf-8'
      ? new TextDecoder('utf-8', { fatal: true }).decode(input)
      : iconv.decode(Buffer.from(input.buffer, input.byteOffset, input.byteLength), encoding)
  } catch {
    throw new ImportParseError(`Could not decode file as ${encoding}`)
  }
  if (text.includes('\0')) throw new ImportParseError('File contains NUL characters')
  return text.replace(/^\uFEFF/u, '')
}

// The input digit limit and record cap keep sums exact at this precision.
export const Money = Decimal.clone({ precision: 96 })
export const ZERO = new Money(0)

export type NumberFormat = 'decimal-dot' | 'swedish' | 'auto'

const decimalDot = /^[+-]?\d+(?:\.\d+)?$/u
const swedish = /^[+-]?(?:\d+|\d{1,3}(?: \d{3})+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/u

/** Trims, and turns the typographic minus and the narrow spaces of bank exports into plain ones. */
export const plainNumber = (value: string) => value.trim().replace(/^\u2212/u, '-').replace(/[\u00a0\u202f]/gu, ' ')

export function parseDecimal(value: string, format: NumberFormat = 'auto'): string {
  const text = plainNumber(value)
  const useSwedish = format === 'swedish' || (format === 'auto' && /[, ]/u.test(text))
  if (text.length > IMPORT_LIMITS.decimalDigits * 2 ||
      !(useSwedish ? swedish : decimalDot).test(text) ||
      text.replace(/\D/gu, '').length > IMPORT_LIMITS.decimalDigits) {
    throw new ImportParseError('Invalid decimal amount')
  }
  const normalized = useSwedish ? text.replace(/[ .]/gu, '').replace(',', '.') : text
  return new Money(normalized).toFixed()
}

export type DateFormat = 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD/MM/YYYY' | 'YYYYMMDD'

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

const datePatterns: Record<DateFormat, RegExp> = {
  'YYYY-MM-DD': /^(\d{4})-(\d{2})-(\d{2})$/u,
  'DD.MM.YYYY': /^(\d{2})\.(\d{2})\.(\d{4})$/u,
  'DD/MM/YYYY': /^(\d{2})\/(\d{2})\/(\d{4})$/u,
  YYYYMMDD: /^(\d{4})(\d{2})(\d{2})$/u,
}

export function parseDate(value: string, format: DateFormat = 'YYYY-MM-DD'): string {
  const match = datePatterns[format].exec(value.trim())
  if (!match) throw new ImportParseError(`Expected a date in ${format} format`)
  const [, first, month, last] = match
  const dayFirst = format.startsWith('DD')
  const year = dayFirst ? last : first
  const day = dayFirst ? first : last
  if (Number(year) < 1 || Number(month) < 1 || Number(month) > 12 ||
      Number(day) < 1 || Number(day) > daysInMonth(Number(year), Number(month))) {
    throw new ImportParseError('Invalid calendar date')
  }
  return `${year}-${month}-${day}`
}

export function parseCurrency(value: string): string {
  const currency = value.trim().toUpperCase()
  if (!/^[A-Z]{3}$/u.test(currency)) throw new ImportParseError('Expected a three-letter currency code')
  return currency
}
