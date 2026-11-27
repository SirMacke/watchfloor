import { IMPORT_LIMITS, ImportParseError, Money, ZERO, normalizeText, parseCurrency, parseDecimal } from '../shared.js'
import type { ImportWarning, ObservationCandidate } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, hasHeaders, normalizeHeader, observation, parseDayFirstDate, previousDay,
  summarize,
} from './common.js'
import type { Dec, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo } from './common.js'

export const ETORO_PARSER_ID = 'etoro-statement'
export const ETORO_PARSER_VERSION = '1'

/**
 * A cell as an xlsx reader returns it: number, string, Date, boolean or empty. The parser takes rows that
 * were already extracted from the workbook (first row = header), so this package needs no xlsx library.
 */
export type SheetCell = string | number | boolean | Date | null | undefined
export type SheetRows = readonly (readonly SheetCell[])[]

const ACTIVITY_HEADERS = ['Date', 'Type', 'Details', 'Amount', 'Realized Equity Change', 'Realized Equity']
const CLOSED_HEADERS = ['Position ID', 'Action', 'Amount', 'Open Date', 'Close Date', 'Profit(USD)']

export const etoroActivityParser: NamedParserInfo = {
  id: `${ETORO_PARSER_ID}/account-activity`,
  version: ETORO_PARSER_VERSION,
  detect: (header) => hasHeaders(header, ACTIVITY_HEADERS),
}

export const etoroClosedPositionsParser: NamedParserInfo = {
  id: `${ETORO_PARSER_ID}/closed-positions`,
  version: ETORO_PARSER_VERSION,
  detect: (header) => hasHeaders(header, CLOSED_HEADERS.slice(0, 5)) && headerHasProfit(header),
}

function headerHasProfit(header: readonly unknown[]): boolean {
  return header.some((h) => /^Profit\s*\(/u.test(normalizeHeader(h)) || normalizeHeader(h) === 'Profit')
}

const TYPE_MAP: Record<string, NamedFlowType> = {
  'deposit': 'deposit',
  'withdraw request': 'withdrawal',
  'withdraw request cancelled': 'withdrawal',
  'withdrawal': 'withdrawal',
  'withdraw fee': 'fee',
  'withdraw fee cancelled': 'fee',
  'deposit conversion fee': 'fee',
  'withdraw conversion fee': 'fee',
  'overnight fee': 'fee',
  'overnight refund': 'fee',
  'commission': 'fee',
  'admin fee': 'fee',
  'inactivity fee': 'fee',
  'sdrt': 'tax',
  'dividend': 'dividend',
  'interest payment': 'interest',
  'interest': 'interest',
  'staking': 'interest',
  'open position': 'buy',
  'position closed': 'sell',
  'refund': 'refund',
}

export function etoroFlowType(label: string): NamedFlowType | undefined {
  const key = label.trim().toLowerCase()
  if (TYPE_MAP[key]) return TYPE_MAP[key]
  if (key.endsWith(' fee')) return 'fee'
  return undefined
}

/** Types eToro lists in the activity sheet without changing anything worth a flow; imported as `other`. */
const KNOWN_OTHER = new Set(['start copy', 'stop copy', 'corp action: split', 'index price adjustment', 'adjustment', 'compensation', 'edit stop loss', 'credit'])

function cellText(value: SheetCell): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  return String(value).trim()
}

/** Numbers as an xlsx reader gives them (doubles) or as text: `1,234.56`, `(12.34)`, `-`, `12 %`. */
export function sheetDecimal(value: SheetCell): string | undefined {
  if (value === null || value === undefined || typeof value === 'boolean' || value instanceof Date) return undefined
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new ImportParseError('Invalid number')
    // Excel keeps 15 significant digits; drop binary noise such as 0.30000000000000004.
    const text = Number(value.toPrecision(15)).toString()
    if (/e/iu.test(text)) return new Money(value.toPrecision(15)).toFixed()
    return new Money(text).toFixed()
  }
  let text = value.trim().replace(/%$/u, '').trim()
  if (!text || text === '-') return undefined
  const negative = /^\(.*\)$/u.test(text)
  if (negative) text = text.slice(1, -1)
  text = text.replace(/,/gu, '')
  const parsed = parseDecimal(text, 'decimal-dot')
  return negative ? new Money(parsed).negated().toFixed() : parsed
}

/** `DD/MM/YYYY HH:MM:SS` text, an ISO string, or a Date (read as UTC). */
export function sheetDate(value: SheetCell): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new ImportParseError('Invalid date')
    return value.toISOString().slice(0, 10)
  }
  const text = cellText(value)
  if (/^\d{4}-\d{2}-\d{2}/u.test(text)) return text.slice(0, 10)
  return parseDayFirstDate(text)
}

function indexer(header: readonly SheetCell[]) {
  const names = header.map(normalizeHeader)
  return (aliases: readonly string[], required = true): number => {
    for (const alias of aliases) {
      const index = names.indexOf(alias)
      if (index >= 0) return index
    }
    if (required) throw new ImportParseError(`Missing column: ${aliases[0]}`)
    return -1
  }
}

function checkSize(rows: SheetRows): void {
  if (rows.length > IMPORT_LIMITS.records + 1) throw new ImportParseError('Sheet exceeds the record limit')
}

/** Parses an instrument from `Details` such as `AAPL/USD` or `NOVO-B/DKK`. */
function instrumentFromDetails(details: string, assetType: string) {
  const match = /^([^/\s]+)\/([A-Z]{3})\b/u.exec(details)
  if (!match) return undefined
  const quote = match[2] === 'GBX' ? 'GBP' : match[2]!
  return { name: match[1]!, symbol: match[1]!, currency: quote, ...(assetType && assetType !== '-' ? { assetType } : {}) }
}

export interface EtoroLedgerDay {
  date: string
  /** Realised equity at end of day: cash plus invested amounts at cost. Excludes unrealised P/L. */
  realizedEquity: string
  /** Free cash outside open positions and copy portfolios, as printed. */
  balance?: string
}

export interface EtoroSummary {
  currency: string
  startDate?: string
  endDate?: string
  values: Record<string, string>
}

export interface ClosedPosition {
  positionId: string
  instrument: string
  side: string
  amount: string
  units?: string
  openDate: string
  closeDate: string
  profit: string
  leverage?: string
  assetType?: string
  isin?: string
  copiedFrom?: string
}

export interface EtoroParseResult extends NamedParseResult {
  parserId: typeof ETORO_PARSER_ID
  currency: string
  ledger: EtoroLedgerDay[]
  summaryValues?: EtoroSummary
  closedPositions: ClosedPosition[]
  /** Realised P/L per close month from Closed Positions, for cross-checking `Position closed` rows. */
  realizedPnlByMonth: Record<string, string>
}

export interface EtoroInput {
  accountActivity: SheetRows
  closedPositions?: SheetRows
  accountSummary?: SheetRows
}

export interface EtoroOptions {
  accountRef?: string
  /** Account currency; read from the summary when present, else USD. */
  currency?: string
}

/**
 * eToro account statement (`etoro-account-statement-<from>-<to>.xlsx`), sheets extracted to rows.
 * Account Activity is a running realised-equity ledger: each movement's `amount` is the row's
 * `Realized Equity Change`, so movements reconcile to the `Realized Equity` column. Trades carry the
 * invested or returned cash in `cashAmount`. Account Summary gives `account_total` anchors from
 * beginning and ending unrealised equity (total equity including open positions).
 */
export function parseEtoroStatement(input: EtoroInput, options: EtoroOptions = {}): EtoroParseResult {
  const warnings: ImportWarning[] = []
  const accountRef = options.accountRef ?? 'etoro'
  const summaryValues = input.accountSummary ? parseEtoroAccountSummary(input.accountSummary, warnings) : undefined
  const currency = parseCurrency(options.currency ?? summaryValues?.currency ?? 'USD')
  const activity = parseActivity(input.accountActivity, accountRef, currency, warnings)
  const closed = input.closedPositions ? parseEtoroClosedPositions(input.closedPositions, warnings) : []
  const realizedPnlByMonth: Record<string, string> = {}
  for (const p of closed) {
    const month = p.closeDate.slice(0, 7)
    realizedPnlByMonth[month] = new Money(realizedPnlByMonth[month] ?? 0).plus(p.profit).toFixed()
  }

  const observations: ObservationCandidate[] = []
  if (summaryValues?.startDate && summaryValues.endDate) {
    const begin = summaryValues.values['Beginning Unrealized Equity']
    const end = summaryValues.values['Ending Unrealized Equity']
    if (begin !== undefined) observations.push(observation(accountRef, 'account_total', previousDay(summaryValues.startDate), currency, begin))
    if (end !== undefined) observations.push(observation(accountRef, 'account_total', summaryValues.endDate, currency, end))
    const endingRealized = summaryValues.values['Ending Realized Equity']
    const last = activity.ledger[activity.ledger.length - 1]
    if (endingRealized !== undefined && last && new Money(endingRealized).minus(last.realizedEquity).abs().gt('0.05')) {
      warnings.push({ code: 'summary-mismatch', message: 'Ending realised equity in the summary differs from the last activity row' })
    }
  }
  const candidates = [...activity.movements, ...observations]
  return {
    parserId: ETORO_PARSER_ID, parserVersion: ETORO_PARSER_VERSION, candidates, warnings, currency,
    ledger: activity.ledger, ...(summaryValues ? { summaryValues } : {}), closedPositions: closed, realizedPnlByMonth,
    summary: summarize(candidates, input.accountActivity.length - 1, 0),
  }
}

function parseActivity(rows: SheetRows, accountRef: string, currency: string, warnings: ImportWarning[]) {
  checkSize(rows)
  const [header, ...data] = rows
  if (!header || !etoroActivityParser.detect(header)) throw new ImportParseError('Not an eToro Account Activity sheet (header mismatch)')
  const col = indexer(header)
  const ix = {
    date: col(['Date']), type: col(['Type']), details: col(['Details']), amount: col(['Amount']),
    units: col(['Units / Contracts', 'Units'], false), change: col(['Realized Equity Change']),
    equity: col(['Realized Equity']), balance: col(['Balance'], false), position: col(['Position ID'], false),
    assetType: col(['Asset type'], false),
  }
  const unknown = new UnknownTypes(warnings)
  const fingerprinter = new Fingerprinter()
  const movements: NamedMovementCandidate[] = []
  const ledger = new Map<string, EtoroLedgerDay>()
  let previous: Dec | undefined
  for (const [offset, row] of data.entries()) {
    const line = offset + 2
    if (row.every((c) => cellText(c) === '')) continue
    try {
      const date = sheetDate(row[ix.date])
      const sourceType = cellText(row[ix.type])
      const details = cellText(row[ix.details]).normalize('NFC')
      const amount = new Money(sheetDecimal(row[ix.amount]) ?? 0)
      const change = new Money(sheetDecimal(row[ix.change]) ?? 0)
      const equityText = sheetDecimal(row[ix.equity])
      const balanceText = ix.balance >= 0 ? sheetDecimal(row[ix.balance]) : undefined
      if (equityText !== undefined) {
        const equity = new Money(equityText)
        if (previous && previous.plus(change).minus(equity).abs().gt('0.011')) {
          warnings.push({ code: 'balance-break', line, message: 'Realised equity does not follow from the previous row' })
        }
        previous = equity
        ledger.set(date, { date, realizedEquity: equity.toFixed(), ...(balanceText !== undefined ? { balance: balanceText } : {}) })
      }
      const mapped = etoroFlowType(sourceType)
      if (!mapped && !KNOWN_OTHER.has(sourceType.toLowerCase())) unknown.note(sourceType, line)
      const flowType = mapped ?? 'other'
      const assetType = ix.assetType >= 0 ? cellText(row[ix.assetType]) : ''
      const positionId = ix.position >= 0 ? cellText(row[ix.position]) : ''
      const units = ix.units >= 0 ? sheetDecimal(row[ix.units]) : undefined
      const isTrade = flowType === 'buy' || flowType === 'sell'
      const instrument = instrumentFromDetails(details, assetType)
      const informationalFee = flowType === 'fee' && change.isZero() && !amount.isZero()
      movements.push(buildMovement(ETORO_PARSER_ID, fingerprinter, {
        accountRef, date, amount: change.toFixed(), currency, description: details ? `${sourceType} · ${details}` : sourceType,
        sourceType, flowType,
        ...(positionId && positionId !== '-' ? { sourceId: positionId } : {}),
        instrument: instrument && (isTrade || flowType === 'dividend' || flowType === 'tax' || flowType === 'fee' || flowType === 'other') ? instrument : undefined,
        quantity: isTrade && units ? (flowType === 'sell' ? new Money(units).abs().negated().toFixed() : new Money(units).abs().toFixed()) : undefined,
        cashAmount: isTrade ? (flowType === 'buy' ? amount.abs().negated() : amount.abs()).toFixed() : undefined,
        realizedPnl: flowType === 'sell' ? change.toFixed() : undefined,
        fee: informationalFee ? amount.abs().toFixed() : undefined,
        balanceAfter: balanceText,
        transferHint: flowType === 'deposit' || flowType === 'withdrawal'
          ? { direction: change.isNegative() ? 'out' : 'in', ...(depositMethod(details) ? { label: depositMethod(details) } : {}), confidence: 'medium' }
          : undefined,
      }))
    } catch (error) {
      warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
    }
  }
  return { movements, ledger: [...ledger.values()] }
}

/** `100.00 EUR CreditCard` → `CreditCard`. */
function depositMethod(details: string): string | undefined {
  const match = /^[\d.,]+\s+[A-Z]{3}\s+(.+)$/u.exec(details)
  return match?.[1]
}

export function parseEtoroAccountSummary(rows: SheetRows, warnings: ImportWarning[] = []): EtoroSummary {
  checkSize(rows)
  const values: Record<string, string> = {}
  let currency = 'USD'
  let startDate: string | undefined
  let endDate: string | undefined
  for (const row of rows) {
    const label = normalizeText(cellText(row[0]))
    const value = row[1]
    if (!label) continue
    if (label === 'Currency' && cellText(value)) currency = parseCurrency(cellText(value))
    else if (label === 'Start Date' && cellText(value)) startDate = sheetDate(value)
    else if (label === 'End Date' && cellText(value)) endDate = sheetDate(value)
    else if (/Equity|Deposits|Withdrawals|Dividends|Fees|Commission|Profit or Loss|Refunds|Credits|Adjustments|Transfer|SDRT|Lending/u.test(label)) {
      try {
        const parsed = sheetDecimal(value)
        if (parsed !== undefined) values[label] = parsed
      } catch {
        warnings.push({ code: 'invalid-summary', message: `Summary value for "${label}" is not a number` })
      }
    }
  }
  return { currency, ...(startDate ? { startDate } : {}), ...(endDate ? { endDate } : {}), values }
}

export function parseEtoroClosedPositions(rows: SheetRows, warnings: ImportWarning[] = []): ClosedPosition[] {
  checkSize(rows)
  const [header, ...data] = rows
  if (!header || !etoroClosedPositionsParser.detect(header)) throw new ImportParseError('Not an eToro Closed Positions sheet (header mismatch)')
  const col = indexer(header)
  const profitIndex = header.map(normalizeHeader).findIndex((h) => /^Profit\s*\(/u.test(h) || h === 'Profit')
  const ix = {
    id: col(['Position ID']), action: col(['Action']), side: col(['Long / Short'], false), amount: col(['Amount']),
    units: col(['Units / Contracts', 'Units'], false), open: col(['Open Date']), close: col(['Close Date']),
    leverage: col(['Leverage'], false), type: col(['Type'], false), isin: col(['ISIN'], false),
    copied: col(['Copied From'], false),
  }
  const result: ClosedPosition[] = []
  for (const [offset, row] of data.entries()) {
    if (row.every((c) => cellText(c) === '')) continue
    try {
      const opt = (index: number) => (index >= 0 && cellText(row[index]) && cellText(row[index]) !== '-' ? cellText(row[index]) : undefined)
      const units = ix.units >= 0 ? sheetDecimal(row[ix.units]) : undefined
      result.push({
        positionId: cellText(row[ix.id]), instrument: cellText(row[ix.action]).normalize('NFC'), side: opt(ix.side) ?? 'Long',
        amount: sheetDecimal(row[ix.amount]) ?? '0', ...(units ? { units } : {}),
        openDate: sheetDate(row[ix.open]), closeDate: sheetDate(row[ix.close]),
        profit: sheetDecimal(row[profitIndex]) ?? '0',
        ...(opt(ix.leverage) ? { leverage: opt(ix.leverage)! } : {}),
        ...(opt(ix.type) ? { assetType: opt(ix.type)! } : {}),
        ...(opt(ix.isin) ? { isin: opt(ix.isin)! } : {}),
        ...(opt(ix.copied) ? { copiedFrom: opt(ix.copied)! } : {}),
      })
    } catch (error) {
      warnings.push({ code: 'invalid-row', line: offset + 2, message: (error as Error).message })
    }
  }
  return result
}

/** Sum of `Position closed` realised P/L per month from the activity, to compare with `realizedPnlByMonth`. */
export function etoroActivityPnlByMonth(result: EtoroParseResult): Record<string, string> {
  const totals: Record<string, string> = {}
  for (const c of result.candidates) {
    if (c.kind !== 'movement' || c.flowType !== 'sell') continue
    const month = c.date.slice(0, 7)
    totals[month] = new Money(totals[month] ?? ZERO).plus(c.amount).toFixed()
  }
  return totals
}
