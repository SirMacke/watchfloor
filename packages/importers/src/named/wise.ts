import { ImportParseError, Money, normalizeText, parseCurrency } from '../shared.js'
import type { ImportWarning, ObservationCandidate } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, endOfDayPockets, hasHeaders, optionalDecimal,
  parseDayFirstDate, readCsvFile, summarize,
} from './common.js'
import type { Dec, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo, TransferHint } from './common.js'

export const WISE_PARSER_ID = 'wise-statement'
export const WISE_PARSER_VERSION = '1'

export const wiseParser: NamedParserInfo = {
  id: WISE_PARSER_ID,
  version: WISE_PARSER_VERSION,
  detect: (header) => hasHeaders(header, ['TransferWise ID', 'Date', 'Amount', 'Currency', 'Running Balance']),
}

export interface WiseOptions {
  accountRef?: string
  /** Names of the owner as Wise prints them; a payer or payee with one of these names marks an own-account transfer. */
  ownNames?: readonly string[]
}

export interface WiseParseResult extends NamedParseResult {
  parserId: typeof WISE_PARSER_ID
  /** Per currency file: first and last balance as printed. */
  balances: { currency: string; rows: number; opening?: string; closing?: string }[]
}

function wiseFlowType(
  id: string, details: string, direction: string, description: string, exchangeFrom: string, exchangeTo: string,
  own: boolean, amount: Dec,
): NamedFlowType | undefined {
  if (id.startsWith('FEE-')) return 'fee'
  const d = details.toUpperCase()
  if (d === 'CONVERSION' || (exchangeFrom && exchangeTo && exchangeFrom !== exchangeTo) || /^converted /iu.test(description)) return 'fx'
  if (d === 'MONEY_ADDED') return 'deposit'
  if (d === 'DEPOSIT') return own ? 'deposit' : 'payment'
  if (d === 'TRANSFER') {
    if (own) return amount.isNegative() ? 'withdrawal' : 'deposit'
    return 'payment'
  }
  if (d === 'CARD' || d === 'DIRECT_DEBIT' || d === 'CARD_CASHBACK') return amount.isNegative() || direction === 'DEBIT' ? 'payment' : 'refund'
  if (d === 'BALANCE_INTEREST' || d === 'INTEREST') return 'interest'
  if (d === 'ACCRUAL_CHARGE' || d === 'FEE') return 'fee'
  if (d === 'BALANCE_CASHBACK' || d === 'REFUND') return 'refund'
  return undefined
}

/**
 * Wise balance statement CSV (inside `statement_<from>_<to>_csv.zip`, one file per currency balance):
 * UTF-8, `,`, quoted, dot decimals, `DD-MM-YYYY` dates, newest first, `Running Balance` after each row.
 * Fee rows have their own `FEE-…` id; `Total fees` on the main row is informational, so `Amount` alone
 * reconciles to the running balance.
 */
export function parseWiseStatements(files: readonly (Uint8Array | string)[], options: WiseOptions = {}): WiseParseResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const accountRef = options.accountRef ?? 'wise'
  const ownNames = new Set((options.ownNames ?? []).map((n) => normalizeText(n).toLowerCase()))
  const movements: NamedMovementCandidate[] = []
  const balanceRows: { accountRef: string; date: string; currency: string; balance: string }[] = []
  const balances: WiseParseResult['balances'] = []
  const fingerprinter = new Fingerprinter()
  let rowCount = 0

  for (const [fileIndex, input] of files.entries()) {
    const { header, rows } = readCsvFile(input, { delimiter: ',' }, warnings)
    if (!wiseParser.detect(header)) throw new ImportParseError(`File ${fileIndex + 1} is not a Wise statement (header mismatch)`)
    rowCount += rows.length
    const ix = {
      id: columnIndex(header, ['TransferWise ID']), date: columnIndex(header, ['Date']),
      dateTime: columnIndex(header, ['Date Time'], false), amount: columnIndex(header, ['Amount']),
      currency: columnIndex(header, ['Currency']), description: columnIndex(header, ['Description']),
      reference: columnIndex(header, ['Payment Reference'], false), balance: columnIndex(header, ['Running Balance']),
      exchangeFrom: columnIndex(header, ['Exchange From'], false), exchangeTo: columnIndex(header, ['Exchange To'], false),
      exchangeRate: columnIndex(header, ['Exchange Rate'], false), payer: columnIndex(header, ['Payer Name'], false),
      payee: columnIndex(header, ['Payee Name'], false), merchant: columnIndex(header, ['Merchant'], false),
      fees: columnIndex(header, ['Total fees'], false), exchangeToAmount: columnIndex(header, ['Exchange To Amount'], false),
      direction: columnIndex(header, ['Transaction Type'], false), details: columnIndex(header, ['Transaction Details Type'], false),
    }
    type Row = { line: number; record: string[]; date: string; stamp: string; amount: Dec; balance?: Dec; currency: string }
    const parsed: Row[] = []
    for (const { record, line } of rows) {
      try {
        const date = parseDayFirstDate(cell(record, ix.date))
        const stamp = cell(record, ix.dateTime)
        const amount = new Money(optionalDecimal(cell(record, ix.amount), 'decimal-dot') ?? '0')
        const balanceText = optionalDecimal(cell(record, ix.balance), 'decimal-dot')
        parsed.push({ line, record, date, stamp, amount, currency: parseCurrency(cell(record, ix.currency)), ...(balanceText ? { balance: new Money(balanceText) } : {}) })
      } catch (error) {
        warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
      }
    }
    // Exports are newest first; keep file order for equal timestamps and walk oldest first.
    const first = parsed[0]
    const last = parsed[parsed.length - 1]
    const newestFirst = !first || !last || first.date > last.date || (first.date === last.date && first.stamp >= last.stamp)
    const chronological = newestFirst ? [...parsed].reverse() : parsed
    let previous: Dec | undefined
    for (const row of chronological) {
      const { record, line, date, amount, currency } = row
      if (previous && row.balance && !previous.plus(amount).eq(row.balance)) {
        warnings.push({ code: 'balance-break', line, message: `Running balance does not follow from the previous row (${currency})` })
      }
      previous = row.balance ?? previous?.plus(amount)
      const id = cell(record, ix.id)
      const description = cell(record, ix.description).normalize('NFC')
      const payer = cell(record, ix.payer)
      const payee = cell(record, ix.payee)
      const counterparty = amount.isNegative() ? (payee || cell(record, ix.merchant)) : payer
      const own = Boolean(counterparty) && ownNames.has(normalizeText(counterparty).toLowerCase())
      const exchangeFrom = cell(record, ix.exchangeFrom)
      const exchangeTo = cell(record, ix.exchangeTo)
      const details = cell(record, ix.details)
      const sourceType = id.startsWith('FEE-') ? `FEE/${details || 'UNKNOWN'}` : details || cell(record, ix.direction) || 'UNKNOWN'
      const mapped = wiseFlowType(id, details, cell(record, ix.direction), description, exchangeFrom, exchangeTo, own, amount)
      if (!mapped) unknown.note(sourceType, line)
      const flowType = mapped ?? 'other'
      const direction = amount.isNegative() ? 'out' : 'in'
      let transferHint: TransferHint | undefined
      if (own) transferHint = { direction, label: counterparty, confidence: 'high' }
      else if (flowType === 'deposit') transferHint = { direction, label: 'top-up from a linked card or bank', confidence: 'medium' }
      const exchangeToAmount = optionalDecimal(cell(record, ix.exchangeToAmount), 'decimal-dot')
      const fxCounter = flowType === 'fx' && exchangeToAmount && exchangeFrom && exchangeTo
        ? (currency === exchangeFrom ? { amount: exchangeToAmount, currency: parseCurrency(exchangeTo) } : undefined)
        : undefined
      const fees = optionalDecimal(cell(record, ix.fees), 'decimal-dot')
      movements.push(buildMovement(WISE_PARSER_ID, fingerprinter, {
        accountRef, date, amount: amount.toFixed(), currency, description, sourceType, flowType,
        ...(id ? { sourceId: id } : {}),
        ...(counterparty ? { counterparty } : {}),
        fxRate: flowType === 'fx' ? optionalDecimal(cell(record, ix.exchangeRate), 'decimal-dot') : undefined,
        fee: fees && !new Money(fees).isZero() && !id.startsWith('FEE-') ? new Money(fees).abs().toFixed() : undefined,
        balanceAfter: row.balance?.toFixed(),
        fxCounter,
        transferHint,
        transferGroupHint: flowType === 'fx' && id ? `wise-fx:${id.replace(/^FEE-/u, '')}` : undefined,
      }))
      if (row.balance) balanceRows.push({ accountRef, date, currency, balance: row.balance.toFixed() })
    }
    const currency = chronological[0]?.currency ?? ''
    balances.push({
      currency, rows: chronological.length,
      ...(chronological[0]?.balance ? { opening: chronological[0].balance.minus(chronological[0].amount).toFixed() } : {}),
      ...(chronological.length && chronological[chronological.length - 1]!.balance
        ? { closing: chronological[chronological.length - 1]!.balance!.toFixed() } : {}),
    })
  }
  const observations: ObservationCandidate[] = endOfDayPockets(balanceRows)
  const candidates = [...movements, ...observations]
  return {
    parserId: WISE_PARSER_ID, parserVersion: WISE_PARSER_VERSION, candidates, warnings, balances: balances.filter((b) => b.rows > 0),
    summary: summarize(candidates, rowCount, 0),
  }
}
