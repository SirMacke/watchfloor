import { ImportParseError, Money, parseCurrency, parseDate } from '../shared.js'
import type { CsvEncoding, ImportWarning } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, hasHeaders, optionalDecimal, pairTransfers,
  readCsvFile, summarize,
} from './common.js'
import type {
  Dec, DerivedObservationCandidate, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo, TransferHint,
} from './common.js'
import { monthEndHoldings, reconstructMonthEndPositions } from './reconstruct.js'
import type { AccountHoldings } from './reconstruct.js'

export const MONTROSE_PARSER_ID = 'montrose-transactions'
export const MONTROSE_PARSER_VERSION = '1'

export type MontroseAccountType = 'ISK' | 'AF' | 'KF' | 'unknown'

export interface MontroseAccountConfig {
  accountRef?: string
  type?: MontroseAccountType
}

export interface MontroseOptions {
  /** Keyed by the value of the `Konto` column. Unlisted accounts get `<prefix><konto>`. */
  accounts?: Record<string, MontroseAccountConfig>
  accountRefPrefix?: string
  encoding?: CsvEncoding
  /** Emit brokerage as its own fee movement, leaving the trade amount net of it. Default true. */
  splitFees?: boolean
  /**
   * Whether `Totalt` already includes `Courtage`. `auto` (default) decides per trade from `Antal × Kurs` when the
   * price, total and brokerage share a currency, and otherwise assumes it is included.
   */
  courtageIncluded?: boolean | 'auto'
}

export interface MontroseAccountSummary {
  number: string
  accountRef: string
  type: MontroseAccountType
  typeSource: 'config' | 'inferred'
  rows: number
  from: string
  to: string
}

export interface MontroseParseResult extends NamedParseResult {
  parserId: typeof MONTROSE_PARSER_ID
  accounts: MontroseAccountSummary[]
}

const HEADER = ['Datum', 'Typ', 'Konto', 'Värdepapper / Beskr.', 'Totalt', 'Totalvaluta']

export const montroseParser: NamedParserInfo = {
  id: MONTROSE_PARSER_ID,
  version: MONTROSE_PARSER_VERSION,
  detect: (header) => hasHeaders(header, HEADER),
}

const TYPE_MAP: Record<string, NamedFlowType> = {
  'insättning': 'deposit',
  'uttag': 'withdrawal',
  'köp': 'buy',
  'sälj': 'sell',
  'försäljning': 'sell',
  'utdelning': 'dividend',
  'ränta': 'interest',
  'inlåningsränta': 'interest',
  'skatt': 'tax',
  'preliminärskatt': 'tax',
  'källskatt': 'tax',
  'utländsk källskatt': 'tax',
  'schablonskatt': 'tax',
  'avkastningsskatt': 'tax',
  'avgift': 'fee',
  'courtage': 'fee',
  'överföring': 'transfer',
  'intern överföring': 'transfer',
  'växling': 'fx',
  'valutaväxling': 'fx',
}

export function montroseFlowType(label: string): NamedFlowType | undefined {
  const key = label.trim().toLowerCase()
  const mapped = TYPE_MAP[key]
  if (mapped) return mapped
  if (key.includes('skatt')) return 'tax'
  if (key.includes('avgift')) return 'fee'
  if (key.includes('ränta')) return 'interest'
  if (key.includes('utdelning')) return 'dividend'
  return undefined
}

/** `ISK` or `Depå` (AF) when the `Konto` value names it. A bare account number tells nothing. */
export function inferMontroseAccountType(konto: string): MontroseAccountType {
  if (/\bisk\b/iu.test(konto)) return 'ISK'
  if (/\bkf\b|kapitalförsäkring/iu.test(konto)) return 'KF'
  if (/dep[åa]|\baf\b/iu.test(konto)) return 'AF'
  return 'unknown'
}

function transferHint(flowType: NamedFlowType, amount: Dec, description: string): TransferHint | undefined {
  if (flowType !== 'deposit' && flowType !== 'withdrawal' && flowType !== 'transfer') return undefined
  const direction = amount.isNegative() ? 'out' : 'in'
  const known = /\b(swish|trustly|bg|bankgiro|autogiro)\b/iu.test(description)
  return { direction, ...(description ? { label: description } : {}), confidence: known ? 'medium' : 'low' }
}

type CourtageMode = 'included' | 'excluded' | 'unknown'

/** Decides whether `Totalt` includes the brokerage, from the gross `Antal × Kurs`. */
function courtageMode(flowType: NamedFlowType, total: Dec, quantity: Dec, price: Dec, fee: Dec): CourtageMode {
  const gross = quantity.abs().times(price.abs())
  const withFee = flowType === 'buy' ? gross.plus(fee) : gross.minus(fee)
  const off = (x: Dec) => total.abs().minus(x).abs()
  const tolerance = Money.max(new Money('0.05'), quantity.abs().times('0.005'))
  const [included, excluded] = [off(withFee), off(gross)]
  if (included.lte(tolerance) && included.lt(excluded)) return 'included'
  if (excluded.lte(tolerance) && excluded.lt(included)) return 'excluded'
  return 'unknown'
}

/**
 * Montrose transactions export: UTF-8 with BOM, `,`, quoted text, newest first, all selected accounts in one
 * file (`Konto`). `Totalt` is the signed cash effect in `Totalvaluta`; `Kurs` is in `Kursvaluta` and `Courtage`
 * in `Courtagevaluta`. Buys and sells change the position in the ISIN by `Antal`.
 */
export function parseMontroseTransactions(input: Uint8Array | string, options: MontroseOptions = {}): MontroseParseResult {
  const warnings: ImportWarning[] = []
  const { header, rows } = readCsvFile(input, { delimiter: ',', encoding: options.encoding, fallbackEncoding: 'cp1252' }, warnings)
  if (!montroseParser.detect(header)) throw new ImportParseError('Not a Montrose transactions export (header mismatch)')
  const ix = {
    date: columnIndex(header, ['Datum']), type: columnIndex(header, ['Typ']), account: columnIndex(header, ['Konto']),
    description: columnIndex(header, ['Värdepapper / Beskr.']), ticker: columnIndex(header, ['Ticker'], false),
    isin: columnIndex(header, ['ISIN'], false), quantity: columnIndex(header, ['Antal'], false),
    price: columnIndex(header, ['Kurs'], false), priceCurrency: columnIndex(header, ['Kursvaluta'], false),
    total: columnIndex(header, ['Totalt']), currency: columnIndex(header, ['Totalvaluta']),
    brokerage: columnIndex(header, ['Courtage'], false), brokerageCurrency: columnIndex(header, ['Courtagevaluta'], false),
  }
  const prefix = options.accountRefPrefix ?? 'montrose:'
  const refFor = (konto: string) => options.accounts?.[konto]?.accountRef ?? `${prefix}${konto.replace(/\s+/gu, '')}`
  const splitFees = options.splitFees ?? true
  const included = options.courtageIncluded ?? 'auto'
  const fingerprinter = new Fingerprinter()
  const unknown = new UnknownTypes(warnings)
  const movements: NamedMovementCandidate[] = []
  const perAccount = new Map<string, string[]>()
  let assumed = 0

  for (const { record, line } of rows) {
    if (record.length < header.length - 2) {
      warnings.push({ code: 'column-count', line, message: 'Unexpected number of columns. Row skipped' })
      continue
    }
    try {
      const date = parseDate(cell(record, ix.date).slice(0, 10))
      const konto = cell(record, ix.account)
      if (!konto) throw new ImportParseError('Account is empty')
      const sourceType = cell(record, ix.type).normalize('NFC')
      const description = cell(record, ix.description).normalize('NFC')
      const amount = new Money(optionalDecimal(cell(record, ix.total), 'auto') ?? '0')
      const currency = parseCurrency(cell(record, ix.currency) || 'SEK')
      const mapped = montroseFlowType(sourceType)
      if (!mapped) unknown.note(sourceType, line)
      const flowType = mapped ?? 'other'
      const quantityText = optionalDecimal(cell(record, ix.quantity), 'auto')
      const price = optionalDecimal(cell(record, ix.price), 'auto')
      const priceCurrency = cell(record, ix.priceCurrency)
      const brokerage = optionalDecimal(cell(record, ix.brokerage), 'auto')
      const brokerageCurrency = cell(record, ix.brokerageCurrency) ? parseCurrency(cell(record, ix.brokerageCurrency)) : currency
      const isin = cell(record, ix.isin)
      const ticker = cell(record, ix.ticker)
      const accountRef = refFor(konto)
      perAccount.set(konto, [...(perAccount.get(konto) ?? []), date])

      const isTrade = flowType === 'buy' || flowType === 'sell'
      const quantity = quantityText === undefined ? undefined
        : isTrade ? new Money(quantityText).abs().times(flowType === 'buy' ? 1 : -1).toFixed() : quantityText
      const fee = brokerage && !new Money(brokerage).isZero() && brokerageCurrency === currency ? new Money(brokerage).abs() : undefined
      let mode: CourtageMode = 'unknown'
      if (fee && isTrade) {
        if (included !== 'auto') mode = included ? 'included' : 'excluded'
        else if (quantity && price && (!priceCurrency || parseCurrency(priceCurrency) === currency)) {
          mode = courtageMode(flowType, amount, new Money(quantity), new Money(price), fee)
        }
        if (mode === 'unknown') { mode = 'included'; assumed += 1 }
      }
      const tradeAmount = fee && splitFees && mode === 'included' ? amount.plus(fee) : amount
      const hasInstrument = Boolean(isin || ticker) || isTrade || flowType === 'dividend'
      const instrument = hasInstrument && (description || isin || ticker) ? {
        name: description || ticker || isin, ...(isin ? { isin } : {}), ...(ticker ? { symbol: ticker } : {}),
        ...(priceCurrency ? { currency: parseCurrency(priceCurrency) } : {}),
      } : undefined
      const base = buildMovement(MONTROSE_PARSER_ID, fingerprinter, {
        accountRef, date, amount: tradeAmount.toFixed(), currency, description: description || sourceType, sourceType, flowType,
        instrument,
        quantity: isTrade || (flowType === 'other' && quantity) ? quantity : undefined,
        price: isTrade || flowType === 'dividend' ? price : undefined,
        fee: brokerage && !new Money(brokerage).isZero() ? new Money(brokerage).abs().toFixed() : undefined,
        transferHint: transferHint(flowType, amount, description),
      })
      movements.push(base)
      // Brokerage outside `Totalt`, or split out of it, is its own cash movement; in another currency it is informational.
      if (fee && (mode === 'excluded' || (mode === 'included' && splitFees)) && isTrade) {
        movements.push(buildMovement(MONTROSE_PARSER_ID, fingerprinter, {
          accountRef, date, amount: fee.negated().toFixed(), currency, description: `Courtage: ${description || sourceType}`,
          sourceType: 'Courtage', flowType: 'fee', ...(instrument ? { instrument } : {}),
        }))
      }
    } catch (error) {
      warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
    }
  }
  if (assumed) {
    warnings.push({ code: 'courtage-assumed', message: `${assumed} trade(s): could not tell from the price whether Totalt includes Courtage; assumed it does` })
  }
  pairTransfers(movements, 'montrose')

  const accounts: MontroseAccountSummary[] = [...perAccount].sort(([a], [b]) => (a < b ? -1 : 1)).map(([number, dates]) => {
    const configured = options.accounts?.[number]?.type
    const sorted = [...dates].sort()
    return {
      number, accountRef: refFor(number), type: configured ?? inferMontroseAccountType(number), typeSource: configured ? 'config' : 'inferred',
      rows: dates.length, from: sorted[0]!, to: sorted[sorted.length - 1]!,
    }
  })
  return {
    parserId: MONTROSE_PARSER_ID, parserVersion: MONTROSE_PARSER_VERSION, candidates: movements, warnings, accounts,
    summary: summarize(movements, rows.length, 0),
  }
}

/** Month-end holdings per account rebuilt from trade quantities; needs opening holdings for accounts older than the file. */
export function montroseMonthEndPositions(
  result: MontroseParseResult, accountRef: string, opening?: { date: string; holdings: Record<string, string> },
): DerivedObservationCandidate[] {
  const movements = result.candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement' && c.sourceType !== 'Courtage')
  return reconstructMonthEndPositions(movements, {
    accountRef, ...(opening ? { opening: opening.holdings, openingDate: opening.date } : {}),
  })
}

/**
 * Month-end holdings of every account in the file, from the first trade to the file's last row, with the last
 * trade price per instrument and month. Holdings older than the file need opening holdings and are not included.
 */
export function montroseMonthEndHoldings(result: MontroseParseResult): AccountHoldings[] {
  const movements = result.candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement')
  return monthEndHoldings(movements, result.summary.dateRange ? { to: result.summary.dateRange.to } : {})
}
