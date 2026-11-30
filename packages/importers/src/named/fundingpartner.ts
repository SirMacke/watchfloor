import { IMPORT_LIMITS, ImportParseError, Money, ZERO, parseCurrency, parseDecimal } from '../shared.js'
import type { ImportWarning, ObservationCandidate } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, hasHeaders, matchLabel, normalizeHeader, observation, summarize,
} from './common.js'
import type { Dec, LoanBookCandidate, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo, TransferHint } from './common.js'
import { loanBookPoints } from './loanbook.js'
import { sheetDate, sheetDecimal } from './etoro.js'
import type { SheetCell, SheetRows } from './etoro.js'

export const FUNDINGPARTNER_PARSER_ID = 'fundingpartner-transactions'
export const FUNDINGPARTNER_PARSER_VERSION = '1'

/** Cash or loans below this mean the file starts mid-history (see the completeness check). */
const ROUNDING_FLOOR = new Money(-1)

const REQUIRED = ['Transaktionsdatum', 'Beskrivning', 'Valuta', 'Investerat belopp', 'Avdrag', 'Nettoränta']

export const fundingpartnerParser: NamedParserInfo = {
  id: FUNDINGPARTNER_PARSER_ID,
  version: FUNDINGPARTNER_PARSER_VERSION,
  detect: (header) => hasHeaders(header, REQUIRED),
}

const DESCRIPTIONS = [
  'Inbetalning från låntagare', 'Utbetalning till låntagare', 'Automatisk utbetalning', 'Till annan valuta', 'Från annan valuta',
  'Inbetalning',
] as const
type Description = typeof DESCRIPTIONS[number]

const FLOW: Record<Description, NamedFlowType> = {
  'Inbetalning': 'deposit',
  'Automatisk utbetalning': 'withdrawal',
  'Till annan valuta': 'transfer',
  'Från annan valuta': 'transfer',
  'Utbetalning till låntagare': 'buy',
  'Inbetalning från låntagare': 'sell',
}

export interface FundingpartnerOptions {
  /** Account ref per currency; default `fundingpartner:<CURRENCY>`. */
  accountRefPrefix?: string
  /**
   * Cash and outstanding loans before the first row, per currency. Default zero, which is right when the
   * file is the full "Past Transactions" history.
   */
  opening?: Record<string, { cash: string; loans: string }>
}

export interface FundingpartnerBalance {
  currency: string
  accountRef: string
  cash: string
  /** Disbursed to borrowers − principal repaid (`Avdrag`). */
  loans: string
  /** cash + loans; omitted when the history is incomplete. */
  value?: string
  complete: boolean
}

export interface FundingpartnerParseResult extends NamedParseResult {
  parserId: typeof FUNDINGPARTNER_PARSER_ID
  balances: FundingpartnerBalance[]
}

/** Numbers as doubles or as text in either Swedish (`1 234,56`) or dot notation. */
function amountOf(value: SheetCell): string | undefined {
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text || text === '-') return undefined
    try {
      return parseDecimal(text.replace(/\s*(?:kr|sek|eur|nok|dkk)$/iu, ''), 'auto')
    } catch {
      return sheetDecimal(text)
    }
  }
  return sheetDecimal(value)
}

/** Finds the header row (the export may put a title above it). */
function headerIndex(rows: SheetRows): number {
  for (let i = 0; i < Math.min(rows.length, 10); i += 1) if (fundingpartnerParser.detect(rows[i] ?? [])) return i
  return -1
}

interface Row {
  line: number
  order: number
  date: string
  currency: string
  label: string
  description?: Description
  amount: Dec
  principal: Dec
  gross?: Dec
  late?: Dec
  platformFee?: Dec
  net?: Dec
  borrower: string
  loanId: string
  otherCurrency?: string
}

/**
 * FundingPartner "Past Transactions" workbook, one file per currency. `Investerat belopp` is the signed cash
 * movement on the client account. Borrower payments are split into repaid principal (`Avdrag`, a sale) and
 * interest (gross interest and the platform fee when they reconcile, else the net). Transfers between the
 * currency accounts (`Till`/`Från annan valuta`) are paired across files.
 *
 * Value per currency = cash (running sum) + disbursed − repaid principal, emitted as one `account_total` per day
 * when the history is complete (cash and loans never below zero).
 */
export function parseFundingpartnerTransactions(
  sheets: readonly SheetRows[], options: FundingpartnerOptions = {},
): FundingpartnerParseResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const prefix = options.accountRefPrefix ?? 'fundingpartner:'
  const parsed: Row[] = []
  let rowCount = 0
  let order = 0
  for (const [fileIndex, rows] of sheets.entries()) {
    if (rows.length > IMPORT_LIMITS.records + 10) throw new ImportParseError('Sheet exceeds the record limit')
    const h = headerIndex(rows)
    if (h < 0) throw new ImportParseError(`File ${fileIndex + 1} is not a FundingPartner transactions export (header mismatch)`)
    const names = rows[h]!.map(normalizeHeader)
    const col = (name: string) => names.indexOf(name)
    const ix = {
      date: col('Transaktionsdatum'), borrower: col('Låntagare'), loan: col('Lånenummer'), description: col('Beskrivning'),
      currency: col('Valuta'), amount: col('Investerat belopp'), principal: col('Avdrag'), gross: col('Bruttoränta'),
      late: col('Dröjsmålsränta'), fee: col('Plattformsarvode'), net: col('Nettoränta'), other: col('Annan valuta'),
    }
    const at = (row: readonly SheetCell[], i: number) => (i < 0 ? null : row[i] ?? null)
    const text = (row: readonly SheetCell[], i: number) => String(at(row, i) ?? '').trim().normalize('NFC')
    const dec = (row: readonly SheetCell[], i: number) => { const v = amountOf(at(row, i)); return v === undefined ? undefined : new Money(v) }
    const fileRows: Row[] = []
    for (let r = h + 1; r < rows.length; r += 1) {
      const row = rows[r] ?? []
      const line = r + 1
      if (row.every((c) => c === null || c === undefined || String(c).trim() === '')) continue
      rowCount += 1
      try {
        const label = text(row, ix.description)
        const description = matchLabel(label, DESCRIPTIONS)
        const principal = dec(row, ix.principal)?.abs() ?? ZERO
        const net = dec(row, ix.net)
        const late = dec(row, ix.late)
        let amount = dec(row, ix.amount)
        if (amount === undefined && description === 'Inbetalning från låntagare') amount = principal.plus(net ?? ZERO)
        if (amount === undefined) throw new ImportParseError('Investerat belopp is empty')
        const other = text(row, ix.other)
        const gross = dec(row, ix.gross)
        const platformFee = dec(row, ix.fee)
        fileRows.push({
          line, order: 0, date: sheetDate(at(row, ix.date)), currency: parseCurrency(text(row, ix.currency)), label,
          ...(description ? { description } : {}), amount, principal,
          ...(gross ? { gross } : {}), ...(late ? { late } : {}), ...(platformFee ? { platformFee } : {}), ...(net ? { net } : {}),
          borrower: text(row, ix.borrower), loanId: text(row, ix.loan),
          ...(other && /^[a-z]{3}$/iu.test(other) ? { otherCurrency: parseCurrency(other) } : {}),
        })
      } catch (error) {
        warnings.push({ code: 'invalid-row', line, message: `File ${fileIndex + 1}: ${(error as Error).message}` })
      }
    }
    const newestFirst = fileRows.length > 1 && fileRows[0]!.date > fileRows[fileRows.length - 1]!.date
    for (const row of newestFirst ? [...fileRows].reverse() : fileRows) parsed.push({ ...row, order: order++ })
  }
  parsed.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order))

  const fingerprinter = new Fingerprinter()
  const movements: NamedMovementCandidate[] = []
  const currencies = [...new Set(parsed.map((r) => r.currency))].sort()
  const books = new Map(currencies.map((c) => [c, {
    cash: new Money(options.opening?.[c]?.cash ?? 0), loans: new Money(options.opening?.[c]?.loans ?? 0), negative: false,
    days: new Map<string, { cash: string; principal: string }>(),
  }]))
  let mismatches = 0
  for (const row of parsed) {
    const book = books.get(row.currency)!
    const accountRef = `${prefix}${row.currency}`
    const flowType = row.description ? FLOW[row.description] : undefined
    if (!flowType) unknown.note(row.label || '(empty)', row.line)
    const common = {
      accountRef, date: row.date, currency: row.currency, sourceType: row.description ?? row.label,
      ...(row.loanId ? { sourceId: row.loanId } : {}), ...(row.borrower ? { counterparty: row.borrower } : {}),
    }
    const push = (m: Omit<NamedMovementCandidate, 'fingerprint' | 'kind' | 'flowTypeHint' | keyof typeof common> & Partial<typeof common>) =>
      movements.push(buildMovement(FUNDINGPARTNER_PARSER_ID, fingerprinter, { ...common, ...m }))
    const direction = row.amount.isNegative() ? 'out' : 'in'
    book.cash = book.cash.plus(row.amount)
    if (row.description === 'Inbetalning från låntagare') {
      book.loans = book.loans.minus(row.principal)
      const rest = row.amount.minus(row.principal)
      if (!row.principal.isZero()) push({ amount: row.principal.toFixed(), description: `Amortering: ${row.label}`, flowType: 'sell' })
      const gross = (row.gross ?? ZERO).plus(row.late ?? ZERO)
      const fee = (row.platformFee ?? ZERO).abs()
      if (!fee.isZero() && gross.minus(fee).eq(rest)) {
        push({ amount: gross.toFixed(), description: `Ränta: ${row.label}`, sourceType: 'Bruttoränta', flowType: 'interest' })
        push({ amount: fee.negated().toFixed(), description: `Plattformsarvode: ${row.label}`, sourceType: 'Plattformsarvode', flowType: 'fee' })
      } else if (!rest.isZero()) {
        const net = row.net ?? ZERO
        if (!rest.eq(net) && !rest.eq(net.plus(row.late ?? ZERO))) mismatches += 1
        push({ amount: rest.toFixed(), description: `Ränta: ${row.label}`, sourceType: 'Nettoränta', flowType: 'interest' })
      }
    } else {
      if (row.description === 'Utbetalning till låntagare') book.loans = book.loans.minus(row.amount)
      const own = row.description === 'Till annan valuta' || row.description === 'Från annan valuta'
      let transferHint: TransferHint | undefined
      if (own) {
        transferHint = { direction, ...(row.otherCurrency ? { counterpartyRef: `${prefix}${row.otherCurrency}` } : {}), label: 'another FundingPartner currency account', confidence: 'high' }
      } else if (flowType === 'deposit' || flowType === 'withdrawal') {
        transferHint = { direction, label: flowType === 'withdrawal' ? 'payout to the linked bank account' : 'bank transfer', confidence: 'medium' }
      }
      push({ amount: row.amount.toFixed(), description: row.label || row.description || '·', flowType: flowType ?? 'other', transferHint })
    }
    // FundingPartner rounds the principal split per payment, so a complete history can dip a few öre below
    // zero; only a shortfall beyond one currency unit means rows before the file are missing.
    if (book.cash.lt(ROUNDING_FLOOR) || book.loans.lt(ROUNDING_FLOOR)) book.negative = true
    book.days.set(row.date, { cash: book.cash.toFixed(), principal: book.loans.toFixed() })
  }
  if (mismatches) warnings.push({ code: 'interest-mismatch', message: `${mismatches} borrower payment(s): the amount less Avdrag differs from Nettoränta; the difference is imported as interest` })
  pairCurrencyTransfers(movements, prefix)

  const observations: ObservationCandidate[] = []
  const loanBook: LoanBookCandidate[] = []
  const balances: FundingpartnerBalance[] = []
  for (const currency of currencies) {
    const book = books.get(currency)!
    const accountRef = `${prefix}${currency}`
    const complete = !book.negative
    if (!complete) {
      warnings.push({ code: 'partial-history', message: `${currency}: cash or outstanding loans go below zero, so the file is not the full history; no values are imported (pass the opening state)` })
    } else {
      for (const [date, day] of book.days) observations.push(observation(accountRef, 'account_total', date, currency, new Money(day.cash).plus(day.principal).toFixed()))
      loanBook.push(...loanBookPoints(accountRef, currency, book.days))
    }
    balances.push({
      currency, accountRef, cash: book.cash.toFixed(), loans: book.loans.toFixed(),
      ...(complete ? { value: book.cash.plus(book.loans).toFixed() } : {}), complete,
    })
  }
  const candidates = [...movements, ...observations]
  return {
    parserId: FUNDINGPARTNER_PARSER_ID, parserVersion: FUNDINGPARTNER_PARSER_VERSION, candidates, warnings, balances, loanBook,
    summary: summarize(candidates, rowCount, 0),
  }
}

/** Pairs `Till annan valuta` with the `Från annan valuta` of the named currency on the same date. */
function pairCurrencyTransfers(movements: NamedMovementCandidate[], prefix: string): void {
  const legs = movements.filter((m) => m.sourceType === 'Till annan valuta' || m.sourceType === 'Från annan valuta')
  for (const out of legs) {
    if (out.sourceType !== 'Till annan valuta' || out.transferGroupHint) continue
    const into = legs.find((m) => m.sourceType === 'Från annan valuta' && !m.transferGroupHint && m.date === out.date
      && m.currency !== out.currency
      && (!out.transferHint?.counterpartyRef || out.transferHint.counterpartyRef === m.accountRef)
      && (!m.transferHint?.counterpartyRef || m.transferHint.counterpartyRef === out.accountRef))
    if (!into) continue
    const group = `${prefix.replace(/:$/u, '')}-fx:${out.fingerprint.slice(0, 16)}`
    out.transferGroupHint = group
    into.transferGroupHint = group
    out.fxCounter = { amount: into.amount, currency: into.currency }
    out.fxRate = new Money(into.amount).div(new Money(out.amount).abs()).toSignificantDigits(10).toFixed()
  }
}

