/**
 * Contract for named-format imports, the raw-file archive and market-data jobs. Same rules as `write.ts`:
 * money is a decimal string, dates are `YYYY-MM-DD`, months `YYYY-MM`, timestamps ISO 8601.
 */
import type { DecimalString, ImportFileInput, ImportPreview, ImportResult } from './write'

export type NamedFormatId = 'avanza-transactions' | 'savelend-transactions' | 'wise-statement' | 'paypal-activity' | 'etoro-statement'
  | 'montrose-transactions' | 'kameo-transactions' | 'fundingpartner-transactions' | 'revolut-statement'
  | 'skandia-statement' | 'northmill-statement' | 'lansforsakringar-statement' | 'froda-statement' | 'fedelta-statement'

/** A named format the wizard recognises without column mapping (from the importer registry). */
export interface ImportFormatInfo {
  id: NamedFormatId
  /** "Avanza transactions". */
  label: string
  /** "Avanza". */
  institution: string
}

// ─── Named imports ───────────────────────────────────────────────────────────

export interface NamedInspectRequest {
  files: ImportFileInput[]
  /** The owner's names as the file prints them; defaults to the person entities' names. */
  ownNames?: string[]
}
/** A source account, portfolio or currency balance found in the files. */
export interface NamedSourceInfo {
  key: string
  label: string
  currencies: string[]
  rows: number
  from: string | null
  to: string | null
  /** Account type when the format tells (Avanza: configured or inferred). */
  accountType?: string
  /** Account an earlier import of this source went into. */
  rememberedAccountId: string | null
  /** Best guess when nothing is remembered (an account at the same institution). */
  suggestedAccountId: string | null
}
export interface NamedInspectResponse {
  /** Null when no named format matches: use the generic CSV mapper or SIE4. */
  format: NamedFormatId | null
  label: string | null
  institution: string | null
  files: { fileName: string; checksum: string }[]
  sources: NamedSourceInfo[]
  rows: number
  warnings: number
  /** Formats that recognise own-account transfers by name (Wise, PayPal, Revolut): the names in use. */
  ownNames?: string[]
}

export interface NamedAnchor {
  /** `<accountId>|<currency>`, as in `NamedReconstruction.key`. */
  key: string
  date: string
  amount: DecimalString
}
export interface NamedOptions {
  format: NamedFormatId
  /** Source key → Watchfloor account id; null or missing skips the source. */
  mapping: Record<string, string | null>
  /** Link own-account transfer legs (default true). */
  linkTransfers?: boolean
  /** Add reconstructed month-end values where an anchor exists (default true). */
  reconstruct?: boolean
  /** Balances entered in the wizard, used as reconstruction anchors. */
  anchors?: NamedAnchor[]
  /**
   * Avanza and Montrose: store month-end holdings rebuilt from the trades, with the last trade price per instrument
   * and month (default true; independent of `reconstruct`). Sent only to turn it off.
   */
  holdings?: boolean
  /**
   * Wise and PayPal: the owner's names as the file prints them. A transfer or payment to or from one of them is an
   * own-account transfer. Defaults to the person entities' names; an empty list turns the rule off.
   */
  ownNames?: string[]
}
export interface NamedImportRequest {
  /** The uploaded files, or `archiveId` to re-parse an archived import. */
  files?: ImportFileInput[]
  archiveId?: string
  named: NamedOptions
}
export interface NamedImportCommitRequest extends NamedImportRequest { token: string }

export interface NamedTransferLink {
  date: string
  account: string
  amount: DecimalString
  currency: string
  text: string
  other: { account: string; date: string; text: string; stored: boolean }
}
export interface NamedReconstruction {
  key: string
  accountId: string
  account: string
  currency: string
  scope: 'account_total' | 'pocket'
  anchor: { date: string; amount: DecimalString; source: string } | null
  /** Month-end values to add (already stored ones excluded). */
  months: { month: string; amount: DecimalString; stored: boolean }[]
  /** Months left alone because a manual, statement or imported value exists. */
  kept: string[]
  /** Why nothing is reconstructed, when nothing is. */
  reason?: string
}
export interface NamedImportPreview extends Omit<ImportPreview, 'parser' | 'months' | 'company'> {
  parser: 'named'
  format: NamedFormatId
  label: string
  accounts: { accountId: string; account: string; sources: string[]; movements: number; observations: number }[]
  skippedSources: string[]
  links: NamedTransferLink[]
  reconstruction: NamedReconstruction[]
  /** Reconstructed month-end values that would be added. */
  reconstructed: number
  /** Month-end holding rows (one per instrument and month) that would be added; stored ones excluded. */
  holdings: number
  /** Trade prices in the files for the mapped accounts; prices already stored are skipped at commit. */
  prices: number
  /** P2P loan-book statements (month ends and the last day) for mapped P2P accounts; stored ones are skipped at commit. */
  loanBook: number
  notes: string[]
}
export interface NamedImportResult extends ImportResult {
  linked: number
  reconstructed: number
  /** Month-end holding rows added. */
  holdings: number
  /** Trade prices added. */
  prices: number
  /** P2P loan-book statements added. */
  loanBook: number
  archived: boolean
}

// ─── Archive ─────────────────────────────────────────────────────────────────

export interface ArchivedImport {
  id: string
  parser: string
  /** Display name of the format: "Avanza", "CSV", "SIE4". */
  label: string
  parserVersion: string
  createdAt: string
  archived: boolean
  keyVersion: string | null
}
export interface ArchiveListResponse { imports: ArchivedImport[] }
export interface ReparseRequest { importId: string }
/** `POST /api/imports/archive/coverage`: complete months per archived named import (D-0027); recorded when `applied`. */
export interface ArchiveCoverageResponse {
  applied: boolean
  imports: { importId: string; label: string; months: { account: string; from: string; to: string }[]; error?: string }[]
}
/** The archived request (without file bytes) and a fresh preview from the archived files. */
export interface ReparseResponse {
  importId: string
  parser: 'csv' | 'sie4' | 'named'
  fileNames: string[]
  options: unknown
  preview: ImportPreview | NamedImportPreview
}

// ─── Market-data jobs ────────────────────────────────────────────────────────

export type JobKind = 'fx-backfill' | 'fx-refresh' | 'kraken-import' | 'price-backfill' | 'price-refresh'
export interface JobRun {
  id: string
  kind: JobKind
  state: 'running' | 'done' | 'failed'
  startedAt: string
  finishedAt: string | null
  trigger: 'manual' | 'schedule'
  message: string | null
  result: Record<string, unknown> | null
}
export interface JobsResponse {
  runs: JobRun[]
  scheduler: { enabled: boolean; nextRun: string | null; time: string }
}
/** `GET /api/instruments`: instruments a position names, with the newest price on record (D-0034). */
export interface InstrumentsResponse {
  instruments: {
    id: string
    name: string
    /** ISIN, else symbol or name. */
    symbol: string
    kind: string
    currency: string
    /** First and last day a position row holds a quantity of it. */
    heldFrom: string
    heldTo: string
    /** True while some account's latest position row still holds it. */
    held: boolean
    /** `provider` is `trade:<format>`, `manual`, a price provider id (`dnb-am`, `avanza`) or `kraken`. */
    price: { date: string; amount: string; currency: string; provider: string } | null
  }[]
}
/** `POST /api/instruments/:id/prices` with `{ date, price, currency? }`. */
export interface ManualPriceResult {
  instrumentId: string
  date: string
  price: string
  currency: string
  /** False when the same price for that day was already entered. */
  inserted: boolean
  /** True when it replaces another price entered for that day. */
  corrected: boolean
}
export interface KrakenImportRequest extends ImportFileInput {
  /** Pair when the file name does not tell, e.g. `XBTEUR`. */
  pair?: string
}
