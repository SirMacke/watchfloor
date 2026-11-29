import { parseCsv } from '../csv.js'
import { ImportParseError, Money, ZERO, decodeImport, stableFingerprint } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import {
  Fingerprinter, UnknownTypes, buildMovement, hasHeaders, normalizeHeader, pairTransfers, summarize,
} from './common.js'
import type {
  DerivedObservationCandidate, LoanBookCandidate, NamedFlowType, NamedMovementCandidate, NamedParseResult, NamedParserInfo,
} from './common.js'
import { loanBookPoints, type LoanBookDay } from './loanbook.js'
import { monthEndsBetween } from './reconstruct.js'

export const SAVELEND_PARSER_ID = 'savelend-transactions'
export const SAVELEND_PARSER_VERSION = '1'

export const savelendParser: NamedParserInfo = {
  id: SAVELEND_PARSER_ID,
  version: SAVELEND_PARSER_VERSION,
  detect: (header) => header.length === 4 && hasHeaders(header, ['Belopp', 'Typ', 'Datum', 'Valuta']),
}

const TYPE_MAP: Record<string, NamedFlowType> = {
  'insättning': 'deposit',
  'uttag': 'withdrawal',
  'depåöverföring': 'transfer',
  'investering': 'buy',
  'köp (andrahandsmarknad)': 'buy',
  'kapitalbelopp': 'sell',
  'försäljning (andrahandsmarknad)': 'sell',
  'ränta': 'interest',
  'dröjsmålsavgift': 'interest',
  'dröjsmålsränta': 'interest',
  'serviceavgift': 'fee',
  'skatt': 'tax',
}

export function savelendFlowType(label: string): NamedFlowType | undefined {
  return TYPE_MAP[label.trim().toLowerCase()]
}

export interface SavelendFile {
  /** Portfolio name, e.g. from the export file name. One export covers one portfolio. */
  portfolio: string
  input: Uint8Array | string
  accountRef?: string
}

export interface SavelendParseResult extends NamedParseResult {
  parserId: typeof SAVELEND_PARSER_ID
  portfolios: { portfolio: string; accountRef: string; rows: number }[]
}

export function savelendAccountRef(portfolio: string): string {
  const slug = portfolio.normalize('NFKD').replace(/[̀-ͯ]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '')
  if (!slug) throw new ImportParseError('Portfolio name is empty')
  return `savelend:${slug}`
}

/**
 * SaveLend transaction export (`transactions_<portfolio>_<from>-<to>.csv`): UTF-8, `,`, dot decimals,
 * newest first, columns Belopp, Typ, Datum, Valuta. No balance column and no portfolio column, so each
 * file is one portfolio. Rows are read with the generic CSV mapper, then typed.
 */
export function parseSavelendTransactions(files: readonly SavelendFile[]): SavelendParseResult {
  const warnings: ImportWarning[] = []
  const unknown = new UnknownTypes(warnings)
  const movements: NamedMovementCandidate[] = []
  const portfolios: SavelendParseResult['portfolios'] = []
  let rows = 0
  for (const file of files) {
    const accountRef = file.accountRef ?? savelendAccountRef(file.portfolio)
    const text = decodeImport(file.input, 'utf-8')
    const header = (text.split(/\r?\n/u, 1)[0] ?? '').split(',').map(normalizeHeader)
    if (!savelendParser.detect(header)) throw new ImportParseError(`Not a SaveLend transactions export: ${file.portfolio}`)
    const generic = parseCsv(text, {
      accountRef, delimiter: ',', numberFormat: 'decimal-dot',
      columns: { date: 'Datum', amount: 'Belopp', description: 'Typ', currency: 'Valuta' },
    })
    warnings.push(...generic.warnings.map((w) => ({ ...w, message: `${file.portfolio}: ${w.message}` })))
    rows += generic.preview.rows
    portfolios.push({ portfolio: file.portfolio, accountRef, rows: generic.preview.rows })
    const fingerprinter = new Fingerprinter()
    for (const row of generic.candidates) {
      if (row.kind !== 'movement') continue
      const mapped = savelendFlowType(row.description)
      if (!mapped) unknown.note(row.description)
      const flowType = mapped ?? 'other'
      const direction = new Money(row.amount).isNegative() ? 'out' : 'in'
      movements.push(buildMovement(SAVELEND_PARSER_ID, fingerprinter, {
        accountRef, date: row.date, amount: row.amount, currency: row.currency, description: row.description,
        sourceType: row.description, flowType,
        transferHint: flowType === 'transfer' ? { direction, label: 'another SaveLend portfolio', confidence: 'medium' }
          : flowType === 'deposit' || flowType === 'withdrawal' ? { direction, confidence: 'low' } : undefined,
      }))
    }
  }
  pairTransfers(movements, 'savelend')
  const loanBook = portfolios.flatMap((p) => portfolioLoanBook(movements, p.accountRef, warnings))
  return {
    parserId: SAVELEND_PARSER_ID, parserVersion: SAVELEND_PARSER_VERSION, candidates: movements, warnings, portfolios, loanBook,
    summary: summarize(movements, rows, 0),
  }
}

/** Cash or principal below this means the file starts after the portfolio's first deposit. */
const ROUNDING_FLOOR = new Money(-1)

/**
 * The portfolio's loan book from its own rows, starting at zero: cash is the running sum of every row, principal at
 * cost moves with investments, purchases, repaid principal and sales. Only for a file that starts at the first
 * deposit (cash and principal never below zero); otherwise nothing, with a warning. The export does not say which
 * claims were sold on (`Forward flow`) or written off, so their principal stays in the principal at cost.
 */
function portfolioLoanBook(movements: readonly NamedMovementCandidate[], accountRef: string, warnings: ImportWarning[]): LoanBookCandidate[] {
  const own = movements.filter((m) => m.accountRef === accountRef).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const currency = own[0]?.currency
  if (!currency) return []
  if (own.some((m) => m.currency !== currency)) {
    warnings.push({ code: 'loan-book-unknown', message: `${accountRef}: more than one currency; no loan book is imported` })
    return []
  }
  let cash = ZERO
  let principal = ZERO
  const days = new Map<string, LoanBookDay>()
  for (const m of own) {
    const amount = new Money(m.amount)
    cash = cash.plus(amount)
    if (m.flowType === 'buy' || m.flowType === 'sell') principal = principal.minus(amount)
    days.set(m.date, { cash: cash.toFixed(), principal: principal.toFixed() })
  }
  // Rows of one day come in no particular order, so only the state at the end of a day is checked.
  if ([...days.values()].some((d) => new Money(d.cash).lt(ROUNDING_FLOOR) || new Money(d.principal).lt(ROUNDING_FLOOR))) {
    warnings.push({ code: 'loan-book-unknown', message: `${accountRef}: cash or principal goes below zero, so the file does not start at the first deposit; no loan book is imported` })
    return []
  }
  return loanBookPoints(accountRef, currency, days)
}

export interface LoanBookMonth {
  accountRef: string
  monthEnd: string
  currency: string
  /** Uninvested cash: running sum of every movement. */
  cash: string
  /** Principal at cost: investments and secondary purchases minus repaid principal. Before impairment. */
  principal: string
  interestYtd: string
}

/**
 * Month-end loan book per portfolio: cash and outstanding principal at cost, from an opening state
 * (default zero, correct only when the file starts at the portfolio's first deposit). Unmapped types
 * move cash but not principal. Returns the table and `reconstructed` observations (pocket = cash,
 * account_total = cash + principal).
 */
export function savelendLoanBook(
  movements: readonly NamedMovementCandidate[],
  options: { accountRef: string; opening?: { date: string; cash: string; principal: string }; to?: string },
): { months: LoanBookMonth[]; observations: DerivedObservationCandidate[] } {
  const relevant = movements.filter((m) => m.accountRef === options.accountRef).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const first = options.opening?.date ?? relevant[0]?.date
  if (!first) return { months: [], observations: [] }
  const currency = relevant[0]?.currency ?? 'SEK'
  if (relevant.some((m) => m.currency !== currency)) throw new ImportParseError('Loan book helper expects one currency per portfolio')
  const last = options.to ?? relevant[relevant.length - 1]?.date ?? first
  let cash = new Money(options.opening?.cash ?? 0)
  let principal = new Money(options.opening?.principal ?? 0)
  let interest = ZERO
  let year = first.slice(0, 4)
  let index = 0
  const months: LoanBookMonth[] = []
  const observations: DerivedObservationCandidate[] = []
  const anchorDate = options.opening?.date ?? first
  for (const monthEnd of monthEndsBetween(first, last)) {
    if (monthEnd.slice(0, 4) !== year) { year = monthEnd.slice(0, 4); interest = ZERO }
    for (; index < relevant.length && relevant[index]!.date <= monthEnd; index += 1) {
      const m = relevant[index]!
      if (options.opening && m.date <= options.opening.date) continue
      const amount = new Money(m.amount)
      cash = cash.plus(amount)
      if (m.flowType === 'buy' || m.flowType === 'sell') principal = principal.minus(amount)
      if (m.flowType === 'interest') interest = interest.plus(amount)
    }
    const row = { accountRef: options.accountRef, monthEnd, currency, cash: cash.toFixed(), principal: principal.toFixed(), interestYtd: interest.toFixed() }
    months.push(row)
    const total = cash.plus(principal).toFixed()
    for (const [scope, amount] of [['pocket', row.cash], ['account_total', total]] as const) {
      observations.push({
        kind: 'observation', accountRef: options.accountRef, scope, effectiveDate: monthEnd, unit: currency, amount,
        derivation: 'reconstructed', anchorDate,
        sourceFingerprint: stableFingerprint(['reconstructed', options.accountRef, scope, monthEnd, currency, amount, anchorDate]),
      })
    }
  }
  return { months, observations }
}
