/**
 * Contract for the write path (mutations and the entry screens' form data).
 * Same rules as `dashboard.ts`: money and quantities are decimal strings, months are `YYYY-MM`,
 * dates `YYYY-MM-DD`, timestamps ISO 8601.
 */

import type { ImportFormatInfo } from './imports'

/** A decimal number as a string, e.g. "1234.50". */
export type DecimalString = string
export type ReportingClass = 'cash' | 'broker' | 'company' | 'p2p' | 'physical' | 'crypto' | 'liability'
export type LiquidityTier = 'immediate' | 'days' | 'months' | 'illiquid' | 'n/a'
export type ValuationMode = 'total' | 'components'
export type EntityKind = 'person' | 'company'
export type FlowType = 'income' | 'spending' | 'transfer' | 'investment_reallocation' | 'debt_principal'
  | 'interest' | 'fee' | 'tax' | 'dividend' | 'refund'

export const REPORTING_CLASSES: readonly ReportingClass[] = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto', 'liability']
export const LIQUIDITY_TIERS: readonly LiquidityTier[] = ['immediate', 'days', 'months', 'illiquid', 'n/a']
export const VALUATION_MODES: readonly ValuationMode[] = ['total', 'components']

/** Error body of a rejected mutation. `field` names the offending input when there is one. */
export interface WriteErrorBody {
  code: string
  message: string
  field?: string
}

// ─── Entry context (GET /api/entry/context) ──────────────────────────────────

export interface EntryEntity { id: string; name: string; kind: EntityKind }
export interface EntryInstitution { id: string; name: string }
export interface EntryPocket { id: string; currency: string }
export interface EntryInstrument { id: string; name: string; symbol: string; kind: string; quoteUnit: string }
export interface EntryAccount {
  id: string
  /** The account's address is `/accounts/<slug>`; links to the entry screens name the account by it too. */
  slug: string
  name: string
  type: string
  holderId: string
  institutionId: string
  institution: string
  reportingClass: ReportingClass
  liquidityTier: string
  freshnessDays: number
  openedOn: string
  closedOn: string | null
  maturityDate: string | null
  /** The company entity a `company` account holds shares in. */
  companyId: string | null
  /** A cash account that never pays for anything: cash flow does not need its statements (D-0032). */
  savingsOnly: boolean
  mode: ValuationMode
  pockets: EntryPocket[]
}
/** A holder's share of a company, in percent ("50", "33.3"). */
export interface EntryOwnership { holderId: string; companyId: string; percent: DecimalString }
export interface EntryTag { id: string; name: string }
export interface EntryMilestone { id: string; date: string; label: string; tagId: string | null }
export interface EntryClose {
  month: string
  revision: number
  reason: string
  createdAt: string
  /** True when the revision was produced by the valuation engine and can be replayed and corrected. */
  engine: boolean
  net: number | null
  state: string
}
export interface EntryContext {
  entities: EntryEntity[]
  institutions: EntryInstitution[]
  accounts: EntryAccount[]
  /** Shares in force today; a holder without one owns the whole company. */
  ownership: EntryOwnership[]
  instruments: EntryInstrument[]
  tags: EntryTag[]
  milestones: EntryMilestone[]
  /** Latest revision per closed month, newest first. */
  closes: EntryClose[]
  /** Named import formats this build recognises. */
  importFormats: ImportFormatInfo[]
  baseCurrency: string
  /** The current calendar month in the instance timezone. */
  currentMonth: string
}

// ─── Accounts ────────────────────────────────────────────────────────────────

export interface AccountInput {
  name: string
  type: string
  /** Existing entity id. */
  holderId: string
  /** Existing institution id, or a new institution's name in `institutionName`. */
  institutionId?: string
  institutionName?: string
  reportingClass: ReportingClass
  liquidityTier: LiquidityTier
  freshnessDays: number
  openedOn: string
  maturityDate?: string | null
  mode: ValuationMode
  /** Pocket currencies; the first is the account currency. */
  currencies: string[]
  /** Company accounts only: the company entity whose shares the account holds, or null for none. */
  companyId?: string | null
}
export type AccountPatch = Partial<Omit<AccountInput, 'currencies' | 'openedOn'>> & {
  openedOn?: string
  /** First day the new mode applies; defaults to today. */
  modeFrom?: string
}
export interface EntityInput { name: string; kind: EntityKind }
/** PUT /api/entities/:id/ownership — the holder's share of the company, 0 < percent ≤ 100. */
export interface OwnershipInput { holderId: string; percent: DecimalString | number }
/** `slug` comes back from the account routes: the account's address is `/accounts/<slug>`. */
export interface CreatedResponse { id: string; slug?: string }

// ─── Manual values ───────────────────────────────────────────────────────────

export interface ValueInput {
  /** Defaults to the month's last day (today for the current month). */
  date?: string
  month: string
  /** Account total (mode `total`). With `accrued` it is the part that can be withdrawn. */
  balance?: DecimalString
  /**
   * Cash accounts in mode `total`: interest earned and not yet paid out, beside `balance`. The account's value
   * is `balance + accrued` (D-0030).
   */
  accrued?: DecimalString
  /** Currency of `balance`; defaults to the account's first pocket. */
  currency?: string
  /** Per-pocket balances (mode `components`). */
  pockets?: { currency: string; amount: DecimalString }[]
  /** Holdings (mode `components`): quantity and, optionally, the unit price at the date. */
  holdings?: { symbol: string; name?: string; kind?: string; quantity: DecimalString; price?: DecimalString; priceCurrency?: string }[]
  /** Components entered list the whole account; anything missing is retired. Default true. */
  complete?: boolean
  note?: string
}
export interface ValueResult {
  inserted: number
  duplicates: number
  /** New observations that revise an earlier manual value for the same date and component. */
  corrections: number
  prices: number
}

/** POST /api/values/accrued-notes — values whose note names an accrued part ("incl. accrued interest 150"). */
export interface AccruedNotesResponse {
  /** True when rows were written. False on a dry run and when there was nothing to write. */
  applied: boolean
  inserted: number
  /** Values that already carry their accrued part (an earlier run, or entered that way). */
  already: number
  /** What a run with `apply` stores: each value again, the same amount, with `accrued` named. */
  found: {
    observationId: string; account: string; slug: string; date: string; currency: string
    /** The stored value, which stays as it is. */
    total: DecimalString
    accrued: DecimalString
    /** `total − accrued`: what can be withdrawn. */
    available: DecimalString
    note: string
  }[]
  /** Values with such a note that are left alone, and why. */
  skipped: { observationId: string; account: string; slug: string; date: string; note: string; reason: string }[]
}

// ─── Imports ─────────────────────────────────────────────────────────────────

export type ImportParser = 'csv' | 'sie4'
export interface CsvMapping {
  date: string
  amount?: string
  debit?: string
  credit?: string
  description?: string
  counterparty?: string
  currency?: string
  balance?: string
}
export interface CsvOptions {
  accountId: string
  mapping: CsvMapping
  encoding?: 'utf-8' | 'latin1' | 'cp1252'
  dateFormat?: 'YYYY-MM-DD' | 'DD.MM.YYYY' | 'DD/MM/YYYY' | 'YYYYMMDD'
  numberFormat?: 'auto' | 'swedish' | 'decimal-dot'
  signConvention?: 'inflow-positive' | 'outflow-positive'
  rowOrder?: 'oldest-first' | 'newest-first'
  defaultCurrency?: string
}
export interface SieOptions {
  /** Existing company entity, or a new one named `companyName`. */
  companyId?: string
  companyName?: string
  /** Company account that receives the monthly book-equity values (optional). */
  accountId?: string
  /** Person entity credited with shareholder contributions. */
  holderId: string
  /** Contributions on 2093 are conditional (villkorat aktieägartillskott). */
  conditional: boolean
  /** Confirmed bookkeeping coverage through this date for the latest fiscal year. */
  coveredThrough?: string
}
export interface ImportFileInput {
  fileName: string
  /** File bytes, base64. */
  content: string
}
export interface InspectResponse {
  delimiter: string
  /** The encoding the sample was read with: the one requested, else detected (UTF-8, then Windows-1252). */
  encoding: 'utf-8' | 'latin1' | 'cp1252'
  columns: string[]
  sample: string[][]
}
export interface ImportRequest extends ImportFileInput {
  parser: ImportParser
  csv?: CsvOptions
  sie?: SieOptions
}
export interface ImportPreview {
  /** Binds an approval to this exact file and these options. */
  token: string
  parser: ImportParser
  checksum: string
  /** The file was committed before; committing again changes nothing. */
  alreadyImported: boolean
  rows: number
  dateRange: { from: string; to: string } | null
  totals: { currency: string; inflows: DecimalString; outflows: DecimalString; net: DecimalString }[]
  counts: { movements: number; observations: number; statementLines: number; contributions: number }
  /** Candidates that already exist (re-import) or repeat inside the file. */
  duplicates: { existing: number; inFile: number }
  warnings: { code: string; message: string; line?: number }[]
  sample: { date: string; text: string; amount: DecimalString; currency: string; duplicate: boolean }[]
  /** SIE4 only: one row per month. `difference` is assets − liabilities − equity. */
  months?: { month: string; coverage: string; result: DecimalString; equity: DecimalString; difference: DecimalString }[]
  company?: { name: string; id: string | null }
}
export interface ImportCommitRequest extends ImportRequest { token: string }
export interface ImportResult {
  importId: string
  inserted: { movements: number; observations: number; statementLines: number; contributions: number }
  updated: { statementLines: number }
  duplicates: number
}

// ─── Close ───────────────────────────────────────────────────────────────────

export interface CloseRequest { month: string }
export interface CloseResult {
  month: string
  revision: number
  complete: boolean
  net: DecimalString
  /** True when the month was already closed with identical content. */
  unchanged: boolean
}
export interface CorrectionRequest { reason: string; months?: string[] }
export interface CorrectionResult {
  published: { month: string; revision: number; net: DecimalString }[]
  unchanged: string[]
  /** Closed months whose revisions predate the engine and are left as they are. */
  skipped: string[]
}

// ─── Movements, tags, milestones ─────────────────────────────────────────────

export interface EntryMovement {
  id: string
  accountId: string
  account: string
  date: string
  amount: DecimalString
  currency: string
  description: string
  flowType: FlowType
  tagIds: string[]
}
export interface MovementsResponse { month: string; movements: EntryMovement[] }
export interface TagInput { name: string }
export interface MovementTagsInput { tagIds: string[] }
export interface MilestoneInput { date: string; label: string; tagId?: string | null }

/* ── Own categorisation rules (D-0033) ─────────────────────────────────── */

/** `POST /api/rules`, `PATCH /api/rules/:id`: words to match and exactly one of a spending category and a flow. */
export interface OwnRuleBody {
  match?: string
  category?: string | null
  flow?: 'transfer' | 'tax' | 'income' | null
  enabled?: boolean
}
export interface OwnRuleRow {
  id: string
  match: string
  priority: number
  enabled: boolean
  category: string | null
  flow: 'transfer' | 'tax' | 'income' | null
}
export interface OwnRulesResponse { rules: OwnRuleRow[] }
