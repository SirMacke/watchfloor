import { ImportParseError, Money, parseCurrency, parseDate } from '../shared.js'
import type { CsvEncoding, ImportWarning } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, cell, columnIndex, hasHeaders, optionalDecimal, pairTransfers,
  readCsvFile, summarize,
} from './common.js'
import type { Dec, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo, TransferHint } from './common.js'
import { monthEndHoldings, reconstructMonthEndPositions } from './reconstruct.js'
import type { AccountHoldings } from './reconstruct.js'
import type { DerivedObservationCandidate } from './common.js'

export const AVANZA_PARSER_ID = 'avanza-transactions'
export const AVANZA_PARSER_VERSION = '1'

export type AvanzaAccountType = 'ISK' | 'KF' | 'AF' | 'SPAR' | 'TJP' | 'IPS' | 'unknown'

export interface AvanzaAccountConfig {
  accountRef?: string
  type?: AvanzaAccountType
}

export interface AvanzaOptions {
  /** Keyed by the account number in the `Konto` column. Unlisted accounts get `<prefix><number>`. */
  accounts?: Record<string, AvanzaAccountConfig>
  accountRefPrefix?: string
  encoding?: CsvEncoding
  /** Emit brokerage as its own fee movement, leaving the trade amount net of it. Default true. */
  splitFees?: boolean
}

export interface AvanzaAccountSummary {
  number: string
  accountRef: string
  type: AvanzaAccountType
  typeSource: 'config' | 'inferred'
  rows: number
  from: string
  to: string
}

export interface AvanzaParseResult extends NamedParseResult {
  parserId: typeof AVANZA_PARSER_ID
  accounts: AvanzaAccountSummary[]
}

const DATE = ['Datum']
const ACCOUNT = ['Konto']
const TYPE = ['Typ av transaktion']
const DESCRIPTION = ['Värdepapper/beskrivning']
const QUANTITY = ['Antal']
const PRICE = ['Kurs']
const AMOUNT = ['Belopp']
const CURRENCY = ['Transaktionsvaluta', 'Valuta']
const BROKERAGE = ['Courtage']
const FX_RATE = ['Valutakurs']
const INSTRUMENT_CURRENCY = ['Instrumentvaluta']
const ISIN = ['ISIN']
const RESULT = ['Resultat']

export const avanzaParser: NamedParserInfo = {
  id: AVANZA_PARSER_ID,
  version: AVANZA_PARSER_VERSION,
  detect: (header) => hasHeaders(header, ['Datum', 'Konto', 'Typ av transaktion', 'Värdepapper/beskrivning', 'Belopp']),
}

const TYPE_MAP: Record<string, NamedFlowType> = {
  'köp': 'buy',
  'sälj': 'sell',
  'insättning': 'deposit',
  'uttag': 'withdrawal',
  'utdelning': 'dividend',
  'inlåningsränta': 'interest',
  'utlåningsränta': 'interest',
  'ränta': 'interest',
  'utbetalning aktielån': 'interest',
  'utländsk källskatt': 'tax',
  'återbetalning utländsk källskatt': 'tax',
  'avkastningsskatt': 'tax',
  'uttag av riskkostnad': 'fee',
  'adr-avgift': 'fee',
  'intern överföring': 'transfer',
  'delåterköp ava internt': 'transfer',
  'överföring från delåterköp': 'transfer',
  'ddl delåterköp via dataclearingen': 'withdrawal',
  'valutaväxling': 'fx',
}

export function avanzaFlowType(label: string): NamedFlowType | undefined {
  const key = label.trim().toLowerCase()
  const mapped = TYPE_MAP[key]
  if (mapped) return mapped
  if (key.startsWith('preliminärskatt') || key.includes('källskatt')) return 'tax'
  if (key.includes('avgift')) return 'fee'
  if (key.includes('ränta')) return 'interest'
  return undefined
}

const KF_MARKERS = new Set(['uttag av riskkostnad', 'avkastningsskatt', 'delåterköp ava internt', 'ddl delåterköp via dataclearingen'])
const TRADE_TYPES = new Set<NamedFlowType>(['buy', 'sell', 'dividend'])

/** KF when insurance-only rows appear; SPAR when only cash rows appear. ISK and AF are not separable from rows. */
export function inferAvanzaAccountType(labels: readonly string[]): AvanzaAccountType {
  const lower = labels.map((l) => l.trim().toLowerCase())
  if (lower.some((l) => KF_MARKERS.has(l))) return 'KF'
  if (lower.some((l) => TRADE_TYPES.has(avanzaFlowType(l) ?? 'other'))) return 'unknown'
  return lower.length > 0 ? 'SPAR' : 'unknown'
}

function transferHint(flowType: NamedFlowType, amount: Dec, description: string, refFor: (n: string) => string): TransferHint | undefined {
  const direction = amount.isNegative() ? 'out' : 'in'
  const internal = /avanzakonto\s+(\d{4,})/iu.exec(description)
  if (internal) return { direction, counterpartyRef: refFor(internal[1]!), confidence: 'high' }
  const external = /^uttag till\s+(.+)$/iu.exec(description)
  if (external) return { direction, label: external[1]!.trim(), confidence: 'medium' }
  if (flowType === 'deposit' || flowType === 'withdrawal' || flowType === 'transfer') {
    return { direction, ...(description ? { label: description } : {}), confidence: 'low' }
  }
  return undefined
}

/**
 * Avanza "Transaktioner" export (`transaktioner_<from>_<to>_….csv`): UTF-8 with BOM, `;`, Swedish decimals,
 * all selected accounts in one file. `Belopp` is the signed cash effect including brokerage.
 */
export function parseAvanzaTransactions(input: Uint8Array | string, options: AvanzaOptions = {}): AvanzaParseResult {
  const warnings: ImportWarning[] = []
  const { header, rows } = readCsvFile(input, { delimiter: ';', encoding: options.encoding, fallbackEncoding: 'cp1252' }, warnings)
  if (!avanzaParser.detect(header)) throw new ImportParseError('Not an Avanza transactions export (header mismatch)')
  const ix = {
    date: columnIndex(header, DATE), account: columnIndex(header, ACCOUNT), type: columnIndex(header, TYPE),
    description: columnIndex(header, DESCRIPTION), quantity: columnIndex(header, QUANTITY, false),
    price: columnIndex(header, PRICE, false), amount: columnIndex(header, AMOUNT),
    currency: columnIndex(header, CURRENCY, false), brokerage: columnIndex(header, BROKERAGE, false),
    fxRate: columnIndex(header, FX_RATE, false), instrumentCurrency: columnIndex(header, INSTRUMENT_CURRENCY, false),
    isin: columnIndex(header, ISIN, false), result: columnIndex(header, RESULT, false),
  }
  const prefix = options.accountRefPrefix ?? 'avanza:'
  const refFor = (number: string) => options.accounts?.[number]?.accountRef ?? `${prefix}${number}`
  const splitFees = options.splitFees ?? true
  const fingerprinter = new Fingerprinter()
  const unknown = new UnknownTypes(warnings)
  const movements: NamedMovementCandidate[] = []
  const perAccount = new Map<string, { labels: string[]; dates: string[] }>()

  for (const { record, line } of rows) {
    if (record.length < header.length - 1) {
      warnings.push({ code: 'column-count', line, message: 'Unexpected number of columns. Row skipped' })
      continue
    }
    try {
      const date = parseDate(cell(record, ix.date))
      const number = cell(record, ix.account)
      if (!number) throw new ImportParseError('Account is empty')
      const sourceType = cell(record, ix.type)
      const description = cell(record, ix.description).normalize('NFC')
      const amount = new Money(optionalDecimal(cell(record, ix.amount), 'swedish') ?? '0')
      const currency = parseCurrency(cell(record, ix.currency) || 'SEK')
      const mapped = avanzaFlowType(sourceType)
      if (!mapped) unknown.note(sourceType, line)
      const flowType = mapped ?? 'other'
      const quantity = optionalDecimal(cell(record, ix.quantity), 'swedish')
      const price = optionalDecimal(cell(record, ix.price), 'swedish')
      const fxRate = optionalDecimal(cell(record, ix.fxRate), 'swedish')
      const brokerage = optionalDecimal(cell(record, ix.brokerage), 'swedish')
      const result = optionalDecimal(cell(record, ix.result), 'swedish')
      const isin = cell(record, ix.isin)
      const instrumentCurrency = cell(record, ix.instrumentCurrency)
      const accountRef = refFor(number)
      const entry = perAccount.get(number) ?? { labels: [], dates: [] }
      entry.labels.push(sourceType)
      entry.dates.push(date)
      perAccount.set(number, entry)

      const isTrade = flowType === 'buy' || flowType === 'sell'
      const fee = isTrade && brokerage && !new Money(brokerage).isZero() ? new Money(brokerage).abs() : undefined
      const tradeAmount = fee && splitFees ? amount.plus(fee) : amount
      const hasInstrument = Boolean(isin) || isTrade || flowType === 'dividend'
      const base = buildMovement(AVANZA_PARSER_ID, fingerprinter, {
        accountRef, date, amount: tradeAmount.toFixed(), currency, description: description || sourceType, sourceType, flowType,
        instrument: hasInstrument && description ? {
          name: description, ...(isin ? { isin } : {}), ...(instrumentCurrency ? { currency: parseCurrency(instrumentCurrency) } : {}),
        } : undefined,
        quantity: isTrade || (flowType === 'other' && quantity) ? quantity : undefined,
        price: isTrade || flowType === 'dividend' ? price : undefined,
        fxRate: isTrade ? fxRate : undefined,
        fee: fee?.toFixed(),
        realizedPnl: flowType === 'sell' ? result : undefined,
        transferHint: transferHint(flowType, amount, description, refFor),
      })
      movements.push(base)
      if (fee && splitFees) {
        movements.push(buildMovement(AVANZA_PARSER_ID, fingerprinter, {
          accountRef, date, amount: fee.negated().toFixed(), currency, description: `Courtage: ${description}`,
          sourceType: 'Courtage', flowType: 'fee', ...(base.instrument ? { instrument: base.instrument } : {}),
        }))
      }
    } catch (error) {
      warnings.push({ code: 'invalid-row', line, message: (error as Error).message })
    }
  }
  pairTransfers(movements, 'avanza')

  const accounts: AvanzaAccountSummary[] = [...perAccount].sort(([a], [b]) => (a < b ? -1 : 1)).map(([number, { labels, dates }]) => {
    const configured = options.accounts?.[number]?.type
    const inferred = inferAvanzaAccountType(labels)
    if (configured && inferred !== 'unknown' && configured !== inferred && !(configured === 'TJP' && inferred === 'KF')) {
      warnings.push({ code: 'account-type-mismatch', message: `Account ${number} is configured as ${configured} but its rows look like ${inferred}` })
    }
    const sorted = [...dates].sort()
    return {
      number, accountRef: refFor(number), type: configured ?? inferred, typeSource: configured ? 'config' : 'inferred',
      rows: labels.length, from: sorted[0]!, to: sorted[sorted.length - 1]!,
    }
  })
  return {
    parserId: AVANZA_PARSER_ID, parserVersion: AVANZA_PARSER_VERSION, candidates: movements, warnings, accounts,
    summary: summarize(movements, rows.length, 0),
  }
}

/** Month-end holdings per account rebuilt from trade quantities; needs opening holdings for accounts older than the file. */
export function avanzaMonthEndPositions(
  result: AvanzaParseResult, accountRef: string, opening?: { date: string; holdings: Record<string, string> },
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
export function avanzaMonthEndHoldings(result: AvanzaParseResult): AccountHoldings[] {
  const movements = result.candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement')
  return monthEndHoldings(movements, result.summary.dateRange ? { to: result.summary.dateRange.to } : {})
}
