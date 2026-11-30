import { parse } from 'csv-parse/sync'
import {
  IMPORT_LIMITS, ImportParseError, Money, decodeImport, normalizeText, parseDate, parseDecimal,
  stableFingerprint,
} from '../shared.js'
import type {
  CsvEncoding, FlowTypeHint, ImportWarning, MovementCandidate, NumberFormat, ObservationCandidate, ParseResult,
} from '../shared.js'

export type Dec = InstanceType<typeof Money>

/** Flow vocabulary of the named importers. `flowTypeHint` maps it onto the shared hint. */
export type NamedFlowType =
  | 'deposit' | 'withdrawal' | 'transfer' | 'buy' | 'sell' | 'dividend' | 'interest' | 'fee' | 'tax' | 'fx'
  | 'payment' | 'refund' | 'other'

/** A hint that a movement is one leg of a transfer between the owner's own accounts. Never applied automatically. */
export interface TransferHint {
  direction: 'in' | 'out'
  /** Account reference of the other leg when the file names it. */
  counterpartyRef?: string
  /** Free-text description of the other side, e.g. a payment method or an external account number. */
  label?: string
  confidence: 'high' | 'medium' | 'low'
}

export interface InstrumentRef {
  name: string
  isin?: string
  symbol?: string
  /** Currency the instrument is quoted in. */
  currency?: string
  assetType?: string
}

export interface NamedMovementCandidate extends MovementCandidate {
  flowType: NamedFlowType
  /** The provider's own transaction-type label, unchanged. */
  sourceType: string
  /** Provider transaction or position id, when the file has one. */
  sourceId?: string
  instrument?: InstrumentRef
  /** Signed units: positive when bought or received. */
  quantity?: string
  /** Price per unit in the instrument currency. */
  price?: string
  /** Provider rate: movement currency per unit of instrument or source currency. */
  fxRate?: string
  /** Fee included in `amount`, as a positive magnitude. Informational when a separate fee movement exists. */
  fee?: string
  /** Effect on the cash pocket when it differs from `amount` (eToro trades). */
  cashAmount?: string
  /** Realised profit or loss reported for a sale. */
  realizedPnl?: string
  /** Balance after this row, as printed in the file. */
  balanceAfter?: string
  /** Other leg of a currency conversion. */
  fxCounter?: { amount: string; currency: string }
  transferHint?: TransferHint
  /** Same value on both legs of a probable own-account transfer or conversion found in the same import. */
  transferGroupHint?: string
}

/** Observation derived by walking movements from an anchor rather than read from the file. */
export type DerivedObservationCandidate = ObservationCandidate & {
  derivation: 'reconstructed'
  anchorDate: string
}

export type NamedCandidate = NamedMovementCandidate | ObservationCandidate

export interface NamedSummary {
  rows: number
  movements: number
  observations: number
  /** Rows deliberately not imported, e.g. memo or authorisation rows. */
  skipped: number
  dateRange: { from: string; to: string } | null
  currencies: string[]
  accountRefs: string[]
  /** Count per provider type label. */
  sourceTypes: Record<string, number>
}

/**
 * A P2P loan book on one day, from the file's own rows: uninvested cash and outstanding principal at cost (before
 * any impairment the file cannot show). Stored as a loan-book statement (`loanBookPoints`).
 */
export interface LoanBookCandidate {
  accountRef: string
  date: string
  currency: string
  cash: string
  principal: string
}

export interface NamedParseResult extends ParseResult {
  candidates: NamedCandidate[]
  summary: NamedSummary
  /** P2P formats whose history is complete: the loan book at each month end and on the last day of the file. */
  loanBook?: LoanBookCandidate[]
}

/** Contract every named importer exports alongside its parse function. */
export interface NamedParserInfo {
  id: string
  version: string
  /** True when a header row looks like this format. Pass cells as read; BOM and whitespace are ignored. */
  detect(headerRow: readonly unknown[]): boolean
}

export function flowTypeHint(flowType: NamedFlowType, amount: string): FlowTypeHint | undefined {
  switch (flowType) {
    case 'deposit': case 'withdrawal': case 'transfer': return 'transfer'
    case 'buy': case 'sell': case 'fx': return 'investment_reallocation'
    case 'dividend': return 'dividend'
    case 'interest': return 'interest'
    case 'fee': return 'fee'
    case 'tax': return 'tax'
    case 'refund': return 'refund'
    case 'payment': return new Money(amount).isNegative() ? 'spending' : 'income'
    case 'other': return undefined
  }
}

export function normalizeHeader(cell: unknown): string {
  return normalizeText(String(cell ?? '').replace(/^﻿/u, ''))
}

export function headerSet(headerRow: readonly unknown[]): Set<string> {
  return new Set(headerRow.map(normalizeHeader))
}

export function hasHeaders(headerRow: readonly unknown[], required: readonly string[]): boolean {
  const set = headerSet(headerRow)
  return required.every((name) => set.has(name))
}

export interface CsvRow {
  record: string[]
  line: number
}

/** Decode, drop an Excel `sep=` line, and split into records. The first record is the header. */
export function readCsvFile(
  input: Uint8Array | string, options: { delimiter: ',' | ';' | '\t'; encoding?: CsvEncoding; fallbackEncoding?: CsvEncoding },
  warnings: ImportWarning[],
): { header: string[]; rows: CsvRow[] } {
  let text: string
  try {
    text = decodeImport(input, options.encoding ?? 'utf-8')
  } catch (error) {
    if (!options.fallbackEncoding || typeof input === 'string') throw error
    text = decodeImport(input, options.fallbackEncoding)
    warnings.push({ code: 'encoding-fallback', message: `File is not valid ${options.encoding ?? 'utf-8'}; decoded as ${options.fallbackEncoding}` })
  }
  let offset = 0
  const sep = /^sep=.\r?\n/u.exec(text)
  if (sep) {
    text = text.slice(sep[0].length)
    offset = 1
  }
  let records: { record: string[]; info: { lines: number } }[]
  try {
    records = parse(text, {
      delimiter: options.delimiter, info: true, relax_column_count: true, skip_empty_lines: true, trim: true,
      max_record_size: IMPORT_LIMITS.recordLength, to: IMPORT_LIMITS.records + 1, bom: true,
    }) as unknown as typeof records
  } catch (error) {
    throw new ImportParseError('Invalid CSV quoting or record exceeds the length limit', (error as { lines?: number }).lines)
  }
  if (records.length > IMPORT_LIMITS.records) throw new ImportParseError('CSV exceeds the record limit')
  const [first, ...rest] = records
  if (!first) throw new ImportParseError('File is empty')
  return {
    header: first.record.map(normalizeHeader),
    rows: rest.map(({ record, info }) => ({ record, line: info.lines + offset })),
  }
}

/** Column lookup by header name with aliases. Throws when a required column is missing. */
export function columnIndex(header: readonly string[], names: readonly string[], required = true): number {
  for (const name of names) {
    const index = header.indexOf(name)
    if (index >= 0) return index
  }
  if (required) throw new ImportParseError(`Missing column: ${names[0]}`)
  return -1
}

export function cell(record: readonly string[], index: number): string {
  return index < 0 ? '' : (record[index] ?? '').trim()
}

/** Parses an amount; empty or a lone dash gives undefined. */
export function optionalDecimal(value: string, format: NumberFormat): string | undefined {
  const text = value.trim()
  if (!text || text === '-') return undefined
  return parseDecimal(text, format)
}

/** `DD-MM-YYYY`, `DD/MM/YYYY` or `DD.MM.YYYY`, optionally followed by a time. */
export function parseDayFirstDate(value: string): string {
  const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T].*)?$/u.exec(value.trim())
  if (!match) throw new ImportParseError(`Expected a day-first date, got "${value.slice(0, 32)}"`)
  return parseDate(`${match[1]!.padStart(2, '0')}/${match[2]!.padStart(2, '0')}/${match[3]}`, 'DD/MM/YYYY')
}

export function previousDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** Assigns ordinals to identical field tuples in file order, as the generic CSV mapper does. */
export class Fingerprinter {
  private readonly seen = new Map<string, number>()

  next(fields: readonly (string | null)[]): string {
    const base = stableFingerprint(fields)
    const count = this.seen.get(base) ?? 0
    this.seen.set(base, count + 1)
    return count === 0 ? base : stableFingerprint(fields, count)
  }
}

export function movementFields(m: Omit<NamedMovementCandidate, 'fingerprint' | 'kind'>, parserId: string): (string | null)[] {
  return ['movement', parserId, m.accountRef, m.date, m.amount, m.currency, m.sourceType, m.description,
    m.sourceId ?? null, m.instrument?.isin ?? m.instrument?.symbol ?? null, m.quantity ?? null]
}

/** Balance rows in chronological order; the last row of each day and currency gives the end-of-day pocket. */
export function endOfDayPockets(
  rows: readonly { accountRef: string; date: string; currency: string; balance: string }[],
): ObservationCandidate[] {
  const last = new Map<string, { accountRef: string; date: string; currency: string; balance: string }>()
  for (const row of rows) last.set(`${row.accountRef}\u0000${row.date}\u0000${row.currency}`, row)
  return [...last.values()].map(({ accountRef, date, currency, balance }) => ({
    kind: 'observation', accountRef, scope: 'pocket', effectiveDate: date, unit: currency, amount: balance,
    sourceFingerprint: stableFingerprint(['observation', accountRef, 'pocket', date, currency, balance]),
  }))
}

export function observation(
  accountRef: string, scope: ObservationCandidate['scope'], date: string, unit: string, amount: string,
): ObservationCandidate {
  return {
    kind: 'observation', accountRef, scope, effectiveDate: date, unit, amount,
    sourceFingerprint: stableFingerprint(['observation', accountRef, scope, date, unit, amount]),
  }
}

/**
 * Links probable own-account transfer legs inside one import: same date and currency, opposite amounts,
 * different accounts, both transfer-like. Each leg is used once; a counterpartyRef, when present, must match.
 */
export function pairTransfers(movements: NamedMovementCandidate[], prefix: string): number {
  const transferLike = (m: NamedMovementCandidate) =>
    m.transferHint !== undefined && ['transfer', 'deposit', 'withdrawal'].includes(m.flowType) && !m.transferGroupHint
  const open = new Map<string, NamedMovementCandidate[]>()
  let pairs = 0
  for (const m of movements) {
    if (!transferLike(m) || !new Money(m.amount).isPositive()) continue
    const key = `${m.date}\u0000${m.currency}\u0000${new Money(m.amount).toFixed()}`
    open.set(key, [...(open.get(key) ?? []), m])
  }
  for (const out of movements) {
    if (!transferLike(out) || !new Money(out.amount).isNegative()) continue
    const key = `${out.date}\u0000${out.currency}\u0000${new Money(out.amount).negated().toFixed()}`
    const candidates = open.get(key) ?? []
    const index = candidates.findIndex((into) => into.accountRef !== out.accountRef &&
      (!out.transferHint?.counterpartyRef || out.transferHint.counterpartyRef === into.accountRef) &&
      (!into.transferHint?.counterpartyRef || into.transferHint.counterpartyRef === out.accountRef))
    if (index < 0) continue
    const [into] = candidates.splice(index, 1)
    const group = `${prefix}:${out.fingerprint.slice(0, 16)}`
    out.transferGroupHint = group
    into!.transferGroupHint = group
    pairs += 1
  }
  return pairs
}

export function summarize(candidates: readonly NamedCandidate[], rows: number, skipped: number): NamedSummary {
  let from: string | undefined
  let to: string | undefined
  const currencies = new Set<string>()
  const accounts = new Set<string>()
  const sourceTypes: Record<string, number> = {}
  let movements = 0
  for (const c of candidates) {
    const date = c.kind === 'movement' ? c.date : c.effectiveDate
    if (!from || date < from) from = date
    if (!to || date > to) to = date
    accounts.add(c.accountRef)
    if (c.kind === 'movement') {
      movements += 1
      currencies.add(c.currency)
      sourceTypes[c.sourceType] = (sourceTypes[c.sourceType] ?? 0) + 1
    } else if (c.scope !== 'position') {
      currencies.add(c.unit)
    }
  }
  return {
    rows, movements, observations: candidates.length - movements, skipped,
    dateRange: from && to ? { from, to } : null,
    currencies: [...currencies].sort(), accountRefs: [...accounts].sort(), sourceTypes,
  }
}

/** One warning per unknown label instead of one per row. */
export class UnknownTypes {
  private readonly seen = new Set<string>()

  constructor(private readonly warnings: ImportWarning[]) {}

  note(label: string, line?: number): void {
    if (this.seen.has(label)) return
    this.seen.add(label)
    this.warnings.push({ code: 'unknown-type', line, message: `Unmapped transaction type "${label}" imported as other` })
  }
}

let cp1252Table: string[] | undefined

/**
 * UTF-8 that tolerates stray single-byte (Windows-1252/Latin-1) characters: every valid UTF-8 sequence is
 * decoded as UTF-8 and every other byte as Windows-1252. For exports that mix both in one file.
 */
export function decodeLenientUtf8(input: Uint8Array | string, warnings?: ImportWarning[]): string {
  if (typeof input === 'string') return decodeImport(input, 'utf-8')
  try {
    return decodeImport(input, 'utf-8')
  } catch (error) {
    if (!(error instanceof ImportParseError) || !/decode/u.test(error.message)) throw error
  }
  cp1252Table ??= Array.from({ length: 256 }, (_, b) => decodeImport(new Uint8Array([b === 0 ? 0x20 : b]), 'cp1252'))
  const out: string[] = []
  let start = 0
  let fallbacks = 0
  const flush = (end: number) => { if (end > start) out.push(new TextDecoder('utf-8').decode(input.subarray(start, end))) }
  for (let i = 0; i < input.length;) {
    const b = input[i]!
    if (b < 0x80) { i += 1; continue }
    const length = b >= 0xc2 && b <= 0xdf ? 2 : b >= 0xe0 && b <= 0xef ? 3 : b >= 0xf0 && b <= 0xf4 ? 4 : 0
    let valid = length > 0 && i + length <= input.length
    for (let k = 1; valid && k < length; k += 1) valid = (input[i + k]! & 0xc0) === 0x80
    if (valid && length >= 3) {
      const second = input[i + 1]!
      if ((b === 0xe0 && second < 0xa0) || (b === 0xed && second > 0x9f) || (b === 0xf0 && second < 0x90) || (b === 0xf4 && second > 0x8f)) valid = false
    }
    if (valid) { i += length; continue }
    flush(i)
    out.push(cp1252Table[b]!)
    fallbacks += 1
    i += 1
    start = i
  }
  flush(input.length)
  warnings?.push({ code: 'encoding-mixed', message: `${fallbacks} byte(s) were not UTF-8 and were read as Windows-1252` })
  const text = out.join('')
  if (text.includes('\0')) throw new ImportParseError('File contains NUL characters')
  return text.replace(/^﻿/u, '')
}

/** Repairs UTF-8 text that was decoded as Latin-1 once (`TillgÃ¤ngligt` → `Tillgängligt`); other text is returned unchanged. */
export function fixMojibake(value: string): string {
  if (!/[ÃÂ][\u0080-¿]/u.test(value) || /[^\u0000-ÿ]/u.test(value)) return value
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(value, (ch) => ch.charCodeAt(0)))
  } catch {
    return value
  }
}

/** Lower-case ASCII skeleton of a label: diacritics removed, punctuation and spaces dropped. */
export function foldLabel(value: string): string {
  return fixMojibake(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '')
}

/**
 * True when a label is the canonical one, spelled with or without its diacritics, with Latin-1 or UTF-8 bytes,
 * or with each non-ASCII letter lost (replacement character or dropped).
 */
export function labelIs(value: string, canonical: string): boolean {
  const folded = foldLabel(value)
  return folded === foldLabel(canonical) || folded === foldLabel(canonical.replace(/[^\u0000-\u007f]/gu, ''))
}

/** The first canonical label that `value` matches (see `labelIs`). */
export function matchLabel<T extends string>(value: string, canonicals: readonly T[]): T | undefined {
  return canonicals.find((c) => labelIs(value, c))
}

export function buildMovement(
  parserId: string, fingerprinter: Fingerprinter, m: Omit<NamedMovementCandidate, 'fingerprint' | 'kind' | 'flowTypeHint'>,
): NamedMovementCandidate {
  const base = { ...m, kind: 'movement' as const }
  const hint = flowTypeHint(m.flowType, m.amount)
  const clean = Object.fromEntries(Object.entries({ ...base, flowTypeHint: hint }).filter(([, v]) => v !== undefined))
  return { ...(clean as Omit<NamedMovementCandidate, 'fingerprint'>), fingerprint: fingerprinter.next(movementFields(m, parserId)) }
}
