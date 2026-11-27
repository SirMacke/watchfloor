import type { ObservationCandidate, ParseResult } from './shared.js'

export const BAS_LABELS = {
  fixedAssets: 'Fixed assets',
  inventoryReceivables: 'Inventory and receivables',
  shortTermInvestments: 'Short-term investments',
  cashAndBank: 'Cash and bank',
  shareCapital: 'Share capital and restricted equity',
  retainedEarnings: 'Retained earnings',
  shareholderContributions: 'Shareholder contributions',
  priorYearResult: 'Prior-year result',
  currentYearResult: 'Result for the year',
  otherEquity: 'Other equity',
  untaxedReserves: 'Untaxed reserves',
  provisions: 'Provisions',
  longTermLiabilities: 'Long-term liabilities',
  currentLiabilities: 'Current liabilities',
  revenue: 'Revenue',
  goods: 'Cost of goods',
  otherExternal: 'Other external costs',
  personnel: 'Personnel costs',
  depreciation: 'Depreciation',
  financial: 'Financial items and appropriations',
  tax: 'Tax',
} as const

export type BasSection = keyof typeof BAS_LABELS

export const ASSET_SECTIONS: readonly BasSection[] = [
  'fixedAssets', 'inventoryReceivables', 'shortTermInvestments', 'cashAndBank',
]
export const EQUITY_SECTIONS: readonly BasSection[] = [
  'shareCapital', 'retainedEarnings', 'shareholderContributions', 'priorYearResult',
  'currentYearResult', 'otherEquity',
]
export const LIABILITY_SECTIONS: readonly BasSection[] = [
  'untaxedReserves', 'provisions', 'longTermLiabilities', 'currentLiabilities',
]
export const PROFIT_AND_LOSS_SECTIONS: readonly BasSection[] = [
  'revenue', 'goods', 'otherExternal', 'personnel', 'depreciation', 'financial', 'tax',
]

export type EquityMovement = 'contribution' | 'shareIssue' | 'dividend' | 'contributionRepayment' | 'other'

export interface Sie4AccountMapping {
  /** Override the default BAS section. Must stay on the same statement (balance sheet or P&L). */
  section?: BasSection
  /** User-supplied flag: contributions on this account are conditional (villkorat aktieägartillskott). */
  conditionalContribution?: boolean
  /** Classify equity vouchers touching this account. */
  equityMovement?: EquityMovement
}

export interface Sie4Options {
  /** Account reference for observation candidates. Defaults to `sie4:<orgnr or company name>`. */
  accountRef?: string
  /** Force a decoding. By default bytes are decoded as PC8 (CP437) unless they are valid non-ASCII UTF-8. */
  encoding?: 'cp437' | 'utf-8'
  /** Confirmed inclusive bookkeeping coverage (YYYY-MM-DD), keyed by relative #RAR year (0, -1, ...). */
  coverageThrough?: Readonly<Record<number, string>>
  accountMappings?: Readonly<Record<string, Sie4AccountMapping>>
  /** Explicit classification of an equity voucher, overriding mappings and heuristics. */
  equityEvents?: readonly { series: string; number: string; kind: EquityMovement }[]
}

export interface Sie4Metadata {
  flag?: string
  program?: { name: string; version?: string }
  format?: string
  encoding: 'cp437' | 'utf-8' | 'text'
  generated?: { date: string; signature?: string }
  sieType?: string
  companyName?: string
  orgNumber?: string
  chartType?: string
  currency: string
}

export interface SieAccount {
  code: string
  name?: string
  type?: string
  sruCodes: string[]
}

export interface SieFiscalPeriod {
  year: number
  startDate: string
  endDate: string
}

export interface SieBalance {
  year: number
  account: string
  amount: string
  quantity?: string
  line: number
}

export interface SieObject {
  dimension: string
  object: string
}

export interface SiePeriodBalance extends SieBalance {
  /** YYYY-MM */
  month: string
  objects: SieObject[]
}

export interface SieTransaction {
  kind: 'TRANS' | 'RTRANS' | 'BTRANS'
  /** `removed` (#BTRANS) and `compatibility-copy` (#TRANS repeating an #RTRANS) do not affect the ledger. */
  status: 'active' | 'removed' | 'compatibility-copy'
  line: number
  account: string
  objects: SieObject[]
  amount: string
  date: string
  description?: string
  quantity?: string
  signature?: string
}

export interface SieVoucher {
  line: number
  series: string
  number: string
  date: string
  description?: string
  registrationDate?: string
  signature?: string
  transactions: SieTransaction[]
}

export interface SieStatementLine {
  /** null for derived lines such as the not-yet-transferred result. */
  account: string | null
  name: string
  amount: string
  conditionalContribution?: boolean
}

export interface SieStatementSection {
  id: BasSection
  label: string
  total: string
  accounts: SieStatementLine[]
}

/**
 * Amounts are presented positive-normal: assets, liabilities and equity positive when they hold
 * their usual balance; P&L lines as their contribution to the result (revenue positive, costs negative).
 */
export interface SieMonthlyStatement {
  /** YYYY-MM */
  month: string
  /** First day the P&L covers: month start, or fiscal-year start for a year-end anchor. */
  periodStart: string
  asOfDate: string
  coverage: 'covered' | 'partial' | 'unverified'
  balanceSheet: {
    sections: SieStatementSection[]
    assets: string
    liabilities: string
    equity: string
    /** P&L result not yet transferred to 2099 (included once, in `currentYearResult`). */
    unpostedResult: string
    /** Assets − liabilities − equity. Zero for a balanced ledger. */
    difference: string
  }
  profitAndLoss: {
    sections: SieStatementSection[]
    result: string
    yearToDateResult: string
  }
  /** Fiscal year to date. opening + contributions + shareIssues + result − dividends − repayments + other = closing. */
  equityBridge: {
    openingEquity: string
    contributions: string
    shareIssues: string
    result: string
    dividends: string
    contributionRepayments: string
    otherEquityChanges: string
    closingEquity: string
    difference: string
    /** Balance of accounts flagged as conditional contributions. */
    conditionalContributions: string
  }
}

export interface SieReconciliation {
  status: 'matched' | 'mismatch' | 'unavailable'
  differences: { account: string; expected: string; actual: string; difference: string }[]
}

export interface SieFiscalYear extends SieFiscalPeriod {
  basis: 'vouchers' | 'period-balances' | 'closing-balances' | 'none'
  coverageThrough: string | null
  months: SieMonthlyStatement[]
  reconciliation: {
    /** Derived year-end account balances against #UB. */
    closingBalances: SieReconciliation
    /** Derived year-end P&L account totals against #RES. */
    results: SieReconciliation
  }
}

export interface Sie4Result extends ParseResult {
  parserId: 'sie4'
  candidates: ObservationCandidate[]
  company: {
    metadata: Sie4Metadata
    accounts: SieAccount[]
    fiscalPeriods: SieFiscalPeriod[]
    openingBalances: SieBalance[]
    closingBalances: SieBalance[]
    reportedResults: SieBalance[]
    periodBalances: SiePeriodBalance[]
    vouchers: SieVoucher[]
    fiscalYears: SieFiscalYear[]
    /** sha256 over normalised financial content; ignores #GEN, #PROGRAM and line layout. */
    contentFingerprint: string
  }
}
