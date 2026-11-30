import { ImportParseError, Money, ZERO, parseCurrency, parseDate } from '../shared.js'
import type { ImportWarning, ObservationCandidate } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, decodeLenientUtf8, fixMojibake, hasHeaders, labelIs,
  matchLabel, observation, optionalDecimal, parseDayFirstDate, readCsvFile, summarize,
} from './common.js'
import type { Dec, LoanBookCandidate, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo } from './common.js'
import { loanBookPoints } from './loanbook.js'

export const KAMEO_PARSER_ID = 'kameo-transactions'
export const KAMEO_PARSER_VERSION = '1'

export const kameoParser: NamedParserInfo = {
  id: KAMEO_PARSER_ID,
  version: KAMEO_PARSER_VERSION,
  detect: (header) => hasHeaders(header, ['Valuta', 'Kontonummer', 'Kontotyp', 'Typ', 'Belopp', 'Saldo', 'Datum']),
}

/** Sub-ledgers of one currency account. Commitments (`Betalningsskyldigheter`) are open bids, not part of the value. */
export type KameoLedger = 'available' | 'reserved' | 'commitments'

export function kameoLedger(kontotyp: string): KameoLedger | undefined {
  if (labelIs(kontotyp, 'Tillgängligt för köp eller uttag') || /^tillg/iu.test(fixMojibake(kontotyp).trim())) return 'available'
  if (/^reserv/iu.test(kontotyp.trim())) return 'reserved'
  if (/^betalningsskyld/iu.test(kontotyp.trim())) return 'commitments'
  return undefined
}

const TYPES = ['Insättning', 'Uttag', 'Köp', 'Ränta', 'Dröjsmålsränta', 'Amortering', 'Växling'] as const
type KameoType = typeof TYPES[number]

export interface KameoOptions {
  /** Account ref per currency; default `kameo:<CURRENCY>`. */
  accountRefPrefix?: string
  /**
   * Outstanding loans at the start of the file, per currency. Without it the loan book starts at zero, which is
   * right only when the file begins at the account's first deposit (checked from the opening balances).
   */
  openingLoans?: Record<string, string>
}

export interface KameoBalance {
  currency: string
  accountRef: string
  /** Opening balances of the available and reserved sub-ledgers, from the first row of each. */
  openingCash: string
  available: string
  reserved: string
  /** Loans at cost: paid out to loans − refunds of cancelled loans − repaid principal. */
  loans: string
  /** available + reserved + loans; omitted when the loan book is not known. */
  value?: string
  /** True when `value` (and the account-total observations) could be computed. */
  complete: boolean
}

export interface KameoParseResult extends NamedParseResult {
  parserId: typeof KAMEO_PARSER_ID
  balances: KameoBalance[]
  /** Rows moved between sub-ledgers (or bid commitments): not imported. */
  internalRows: number
}

interface Row {
  line: number
  order: number
  currency: string
  ledger: KameoLedger
  type?: KameoType
  label: string
  amount: Dec
  saldo?: Dec
  date: string
  reference: string
  description: string
}

function kameoDate(value: string): string {
  const text = value.trim()
  if (/^\d{4}-\d{2}-\d{2}/u.test(text)) return parseDate(text.slice(0, 10))
  return parseDayFirstDate(text)
}

/** How a row affects the value: an external or income flow, a loan movement, or an internal shift between sub-ledgers. */
function classify(row: Row): { flowType: NamedFlowType; loans: Dec } | 'internal' | undefined {
  const { ledger, type, amount, reference } = row
  const negative = amount.isNegative()
  switch (type) {
    case 'Insättning':
      return ledger === 'reserved' && amount.isPositive() ? { flowType: 'deposit', loans: ZERO } : 'internal'
    case 'Uttag':
      return ledger === 'reserved' && negative && reference && !labelIs(reference, 'Uttag') ? { flowType: 'withdrawal', loans: ZERO } : 'internal'
    case 'Köp':
      if (ledger === 'reserved' && negative) return { flowType: 'buy', loans: amount.negated() }
      if (ledger === 'available' && amount.isPositive()) return { flowType: 'sell', loans: amount.negated() }
      return 'internal'
    case 'Ränta': case 'Dröjsmålsränta':
      return { flowType: 'interest', loans: ZERO }
    case 'Amortering':
      return { flowType: 'sell', loans: amount.negated() }
    case 'Växling':
      return { flowType: 'transfer', loans: ZERO }
    default:
      return undefined
  }
}

/**
 * Kameo transactions export: `,`, quoted text, one cash account per currency split into sub-ledgers (`Kontotyp`)
 * with a running `Saldo` each. The file is UTF-8 but may carry Latin-1 bytes in some fields; both forms are read.
 *
 * - **Value per currency** = available + reserved balance + outstanding loans. Loans = reserved-ledger `Köp` paid
 *   out − available-ledger `Köp` refunded (cancelled loans) − `Amortering`.
 * - **External flows:** reserved-ledger `Insättning` in, reserved-ledger `Uttag` with a payment reference out.
 *   Moves between the sub-ledgers (bid reservations, the `Uttag` pair referenced `Uttag`) and bid commitments
 *   are not imported. `Ränta` and `Dröjsmålsränta` are interest; `Växling` moves money between currency accounts.
 * - **Observations:** one `account_total` per currency and day, when the loan book is known.
 */
export function parseKameoTransactions(files: readonly (Uint8Array | string)[], options: KameoOptions = {}): KameoParseResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const prefix = options.accountRefPrefix ?? 'kameo:'
  const parsed: Row[] = []
  let rowCount = 0
  let order = 0
  for (const [fileIndex, input] of files.entries()) {
    const text = decodeLenientUtf8(input, warnings)
    const { header, rows } = readCsvFile(text, { delimiter: ',' }, warnings)
    if (!kameoParser.detect(header)) throw new ImportParseError(`File ${fileIndex + 1} is not a Kameo transactions export (header mismatch)`)
    rowCount += rows.length
    const ix = {
      currency: columnIndex(header, ['Valuta']), ledger: columnIndex(header, ['Kontotyp']), type: columnIndex(header, ['Typ']),
      amount: columnIndex(header, ['Belopp']), saldo: columnIndex(header, ['Saldo']), date: columnIndex(header, ['Datum']),
      reference: columnIndex(header, ['Referens'], false), description: columnIndex(header, ['Beskrivning'], false),
    }
    const fileRows: Row[] = []
    for (const { record, line } of rows) {
      try {
        const kontotyp = fixMojibake(cell(record, ix.ledger))
        const ledger = kameoLedger(kontotyp)
        if (!ledger) throw new ImportParseError(`Unknown account type "${kontotyp.slice(0, 40)}"`)
        const label = fixMojibake(cell(record, ix.type)).normalize('NFC')
        const saldo = optionalDecimal(cell(record, ix.saldo), 'auto')
        fileRows.push({
          line, order: 0, currency: parseCurrency(cell(record, ix.currency)), ledger, label, type: matchLabel(label, TYPES),
          amount: new Money(optionalDecimal(cell(record, ix.amount), 'auto') ?? '0'), ...(saldo ? { saldo: new Money(saldo) } : {}),
          date: kameoDate(cell(record, ix.date)), reference: fixMojibake(cell(record, ix.reference)).normalize('NFC'),
          description: fixMojibake(cell(record, ix.description)).normalize('NFC'),
        })
      } catch (error) {
        warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
      }
    }
    // Walk oldest first; rows of one day keep their file order (reversed when the file is newest first).
    const newestFirst = fileRows.length > 1 && fileRows[0]!.date > fileRows[fileRows.length - 1]!.date
    for (const row of newestFirst ? [...fileRows].reverse() : fileRows) parsed.push({ ...row, order: order++ })
  }
  parsed.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order))

  // Running balance per currency and sub-ledger: check it, and keep the opening balance.
  const saldo = new Map<string, { opening: Dec; current: Dec }>()
  for (const row of parsed) {
    const key = `${row.currency}\u0000${row.ledger}`
    const state = saldo.get(key)
    if (!state) {
      const opening = row.saldo ? row.saldo.minus(row.amount) : ZERO
      saldo.set(key, { opening, current: row.saldo ?? row.amount })
      continue
    }
    const expected = state.current.plus(row.amount)
    if (row.saldo && !row.saldo.eq(expected)) {
      warnings.push({ code: 'balance-break', line: row.line, message: `Running balance does not follow from the previous row (${row.currency}, ${row.ledger})` })
    }
    state.current = row.saldo ?? expected
  }

  const fingerprinter = new Fingerprinter()
  const movements: NamedMovementCandidate[] = []
  const internalSum = new Map<string, Dec>()
  let internalRows = 0
  type Day = { available: Dec; reserved: Dec; loans: Dec }
  const books = new Map<string, Day & { negative: boolean; days: Map<string, Day> }>()
  const currencies = [...new Set(parsed.map((r) => r.currency))].sort()
  for (const currency of currencies) {
    const opening = (ledger: KameoLedger) => saldo.get(`${currency}\u0000${ledger}`)?.opening ?? ZERO
    books.set(currency, {
      available: opening('available'), reserved: opening('reserved'), loans: new Money(options.openingLoans?.[currency] ?? 0),
      negative: false, days: new Map(),
    })
  }
  for (const row of parsed) {
    const book = books.get(row.currency)!
    if (row.ledger !== 'commitments') {
      book[row.ledger] = row.saldo ?? book[row.ledger].plus(row.amount)
    }
    const kind = row.ledger === 'commitments' ? 'internal' : classify(row)
    if (kind === 'internal') {
      internalRows += 1
      if (row.ledger !== 'commitments') internalSum.set(row.currency, (internalSum.get(row.currency) ?? ZERO).plus(row.amount))
    } else {
      if (!kind) unknown.note(row.label || '(empty)', row.line)
      const flowType = kind?.flowType ?? 'other'
      if (kind) book.loans = book.loans.plus(kind.loans)
      if (book.loans.isNegative()) book.negative = true
      const accountRef = `${prefix}${row.currency}`
      const direction = row.amount.isNegative() ? 'out' : 'in'
      movements.push(buildMovement(KAMEO_PARSER_ID, fingerprinter, {
        accountRef, date: row.date, amount: row.amount.toFixed(), currency: row.currency,
        description: row.description || row.type || row.label, sourceType: row.type ?? row.label, flowType,
        ...(row.reference ? { sourceId: row.reference } : {}),
        ...(row.saldo ? { balanceAfter: row.saldo.toFixed() } : {}),
        transferHint: flowType === 'deposit' || flowType === 'withdrawal' ? { direction, confidence: 'low' }
          : flowType === 'transfer' ? { direction, label: 'another Kameo currency account', confidence: 'high' } : undefined,
      }))
    }
    book.days.set(row.date, { available: book.available, reserved: book.reserved, loans: book.loans })
  }
  for (const [currency, sum] of internalSum) {
    if (!sum.isZero()) {
      warnings.push({ code: 'internal-imbalance', message: `${currency}: moves between sub-ledgers do not net to zero (${sum.toFixed()}); the value may be off` })
    }
  }
  pairConversions(movements, prefix)

  const observations: ObservationCandidate[] = []
  const loanBook: LoanBookCandidate[] = []
  const balances: KameoBalance[] = []
  for (const currency of currencies) {
    const book = books.get(currency)!
    const accountRef = `${prefix}${currency}`
    const openingCash = (saldo.get(`${currency}\u0000available`)?.opening ?? ZERO).plus(saldo.get(`${currency}\u0000reserved`)?.opening ?? ZERO)
    const known = options.openingLoans?.[currency] !== undefined || openingCash.isZero()
    const complete = known && !book.negative
    if (!known) {
      warnings.push({ code: 'partial-history', message: `${currency}: the file starts with a balance of ${openingCash.toFixed()}, so outstanding loans are unknown; no values are imported (pass openingLoans or export from the first deposit)` })
    } else if (book.negative) {
      warnings.push({ code: 'partial-history', message: `${currency}: outstanding loans go below zero, so the file does not start at the first loan; no values are imported` })
    }
    if (complete) {
      for (const [date, day] of book.days) {
        observations.push(observation(accountRef, 'account_total', date, currency, day.available.plus(day.reserved).plus(day.loans).toFixed()))
      }
      loanBook.push(...loanBookPoints(accountRef, currency, new Map([...book.days].map(([date, day]) =>
        [date, { cash: day.available.plus(day.reserved).toFixed(), principal: day.loans.toFixed() }]))))
    }
    balances.push({
      currency, accountRef, openingCash: openingCash.toFixed(), available: book.available.toFixed(), reserved: book.reserved.toFixed(),
      loans: book.loans.toFixed(), ...(complete ? { value: book.available.plus(book.reserved).plus(book.loans).toFixed() } : {}), complete,
    })
  }
  const candidates = [...movements, ...observations]
  return {
    parserId: KAMEO_PARSER_ID, parserVersion: KAMEO_PARSER_VERSION, candidates, warnings, balances, internalRows, loanBook,
    summary: summarize(candidates, rowCount, internalRows),
  }
}

/** Links the two legs of a currency exchange: same date, money out of one currency account and into another. */
function pairConversions(movements: NamedMovementCandidate[], prefix: string): number {
  const fx = movements.filter((m) => m.flowType === 'transfer' && m.sourceType === 'Växling' && !m.transferGroupHint)
  let pairs = 0
  for (const out of fx) {
    if (!new Money(out.amount).isNegative() || out.transferGroupHint) continue
    const into = fx.find((m) => !m.transferGroupHint && m !== out && m.date === out.date && m.currency !== out.currency && new Money(m.amount).isPositive())
    if (!into) continue
    const group = `${prefix.replace(/:$/u, '')}-fx:${out.fingerprint.slice(0, 16)}`
    out.transferGroupHint = group
    into.transferGroupHint = group
    out.fxCounter = { amount: into.amount, currency: into.currency }
    out.fxRate = new Money(into.amount).div(new Money(out.amount).abs()).toSignificantDigits(10).toFixed()
    out.transferHint = { ...out.transferHint!, counterpartyRef: into.accountRef }
    into.transferHint = { ...into.transferHint!, counterpartyRef: out.accountRef }
    pairs += 1
  }
  return pairs
}
