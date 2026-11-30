import { ImportParseError, decodeImport } from '../shared.js'
import type { ImportWarning } from '../shared.js'
import { AVANZA_PARSER_ID, AVANZA_PARSER_VERSION, avanzaParser, parseAvanzaTransactions } from './avanza.js'
import type { AvanzaAccountSummary } from './avanza.js'
import { pairTransfers, summarize } from './common.js'
import type { NamedCandidate, NamedMovementCandidate, NamedParseResult } from './common.js'
import { ETORO_PARSER_ID, ETORO_PARSER_VERSION, etoroActivityParser, parseEtoroStatement } from './etoro.js'
import type { EtoroParseResult } from './etoro.js'
import { PAYPAL_PARSER_ID, PAYPAL_PARSER_VERSION, parsePaypalActivity, paypalParser } from './paypal.js'
import { SAVELEND_PARSER_ID, SAVELEND_PARSER_VERSION, parseSavelendTransactions, savelendAccountRef, savelendParser } from './savelend.js'
import { WISE_PARSER_ID, WISE_PARSER_VERSION, parseWiseStatements, wiseParser } from './wise.js'
import { etoroInputFromSheets, looksLikeXlsx, readWorkbookSheets } from './xlsx.js'
import { MONTROSE_PARSER_ID, MONTROSE_PARSER_VERSION, montroseParser, parseMontroseTransactions } from './montrose.js'
import type { MontroseAccountSummary } from './montrose.js'
import { KAMEO_PARSER_ID, KAMEO_PARSER_VERSION, kameoParser, parseKameoTransactions } from './kameo.js'
import {
  FUNDINGPARTNER_PARSER_ID, FUNDINGPARTNER_PARSER_VERSION, fundingpartnerParser, parseFundingpartnerTransactions,
} from './fundingpartner.js'
import { REVOLUT_PARSER_ID, REVOLUT_PARSER_VERSION, parseRevolutStatements, revolutParser } from './revolut.js'
import { readStatementPdfs, wholeMonths } from './bank-pdf.js'
import type { BankStatementResult, StatementCoverage } from './bank-pdf.js'
import { firstPageLines, looksLikePdf, readPdfText } from './pdf.js'
import { SKANDIA_PARSER_ID, SKANDIA_PARSER_VERSION, parseSkandiaStatements, skandiaParser } from './skandia.js'
import { NORTHMILL_PARSER_ID, NORTHMILL_PARSER_VERSION, northmillParser, parseNorthmillStatements } from './northmill.js'
import { FEDELTA_PARSER_ID, FRODA_PARSER_ID, FRODA_PARSER_VERSION, fedeltaParser, frodaParser, parseFrodaStatements } from './froda.js'
import {
  LANSFORSAKRINGAR_PARSER_ID, LANSFORSAKRINGAR_PARSER_VERSION, lansforsakringarParser, parseLansforsakringarStatements,
} from './lansforsakringar.js'
import { monthEndHoldings } from './reconstruct.js'
import type { AccountHoldings } from './reconstruct.js'

/** Named file formats the import wizard can run end to end. */
export const NAMED_FORMATS = [
  AVANZA_PARSER_ID, SAVELEND_PARSER_ID, WISE_PARSER_ID, PAYPAL_PARSER_ID, ETORO_PARSER_ID,
  MONTROSE_PARSER_ID, KAMEO_PARSER_ID, FUNDINGPARTNER_PARSER_ID, REVOLUT_PARSER_ID,
  SKANDIA_PARSER_ID, NORTHMILL_PARSER_ID, LANSFORSAKRINGAR_PARSER_ID, FRODA_PARSER_ID, FEDELTA_PARSER_ID,
] as const
export type NamedFormat = typeof NAMED_FORMATS[number]

/** `ownNames`: the format recognises own-account transfers by the owner's name (`NamedRunOptions.ownNames`). */
export const NAMED_FORMAT_INFO: Record<NamedFormat, { label: string; institution: string; version: string; multiFile: boolean; ownNames?: boolean }> = {
  [AVANZA_PARSER_ID]: { label: 'Avanza transactions', institution: 'Avanza', version: AVANZA_PARSER_VERSION, multiFile: true },
  [SAVELEND_PARSER_ID]: { label: 'SaveLend transactions', institution: 'SaveLend', version: SAVELEND_PARSER_VERSION, multiFile: true },
  [WISE_PARSER_ID]: { label: 'Wise statement', institution: 'Wise', version: WISE_PARSER_VERSION, multiFile: true, ownNames: true },
  [PAYPAL_PARSER_ID]: { label: 'PayPal activity', institution: 'PayPal', version: PAYPAL_PARSER_VERSION, multiFile: true, ownNames: true },
  [ETORO_PARSER_ID]: { label: 'eToro account statement', institution: 'eToro', version: ETORO_PARSER_VERSION, multiFile: true },
  [MONTROSE_PARSER_ID]: { label: 'Montrose transactions', institution: 'Montrose', version: MONTROSE_PARSER_VERSION, multiFile: true },
  [KAMEO_PARSER_ID]: { label: 'Kameo transactions', institution: 'Kameo', version: KAMEO_PARSER_VERSION, multiFile: true },
  [FUNDINGPARTNER_PARSER_ID]: { label: 'FundingPartner past transactions', institution: 'FundingPartner', version: FUNDINGPARTNER_PARSER_VERSION, multiFile: true },
  [REVOLUT_PARSER_ID]: { label: 'Revolut statement', institution: 'Revolut', version: REVOLUT_PARSER_VERSION, multiFile: true, ownNames: true },
  [SKANDIA_PARSER_ID]: { label: 'Skandia account statement (PDF)', institution: 'Skandia', version: SKANDIA_PARSER_VERSION, multiFile: true, ownNames: true },
  [NORTHMILL_PARSER_ID]: { label: 'Northmill account statement (PDF)', institution: 'Northmill', version: NORTHMILL_PARSER_VERSION, multiFile: true, ownNames: true },
  [LANSFORSAKRINGAR_PARSER_ID]: {
    label: 'Länsförsäkringar account statement (PDF)', institution: 'Länsförsäkringar', version: LANSFORSAKRINGAR_PARSER_VERSION, multiFile: true,
    ownNames: true,
  },
  [FRODA_PARSER_ID]: { label: 'Froda account statement (PDF)', institution: 'Froda', version: FRODA_PARSER_VERSION, multiFile: true },
  [FEDELTA_PARSER_ID]: { label: 'Fedelta account statement (PDF)', institution: 'Fedelta', version: FRODA_PARSER_VERSION, multiFile: true },
}

export interface NamedFile {
  fileName: string
  bytes: Uint8Array
}

export interface DetectedFile {
  /** Named format, or null for "use the generic CSV mapper" (or SIE4). */
  format: NamedFormat | null
  container: 'csv' | 'xlsx' | 'pdf'
  header: string[]
}

function splitHeader(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1 } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) { cells.push(cell.trim()); cell = '' } else cell += ch
  }
  cells.push(cell.trim())
  return cells
}

const DETECTORS = [
  avanzaParser, savelendParser, wiseParser, paypalParser, etoroActivityParser, montroseParser, kameoParser, fundingpartnerParser,
  revolutParser,
]

/** PDF statements are recognised from the text lines of their first page. */
const PDF_DETECTORS = [skandiaParser, northmillParser, lansforsakringarParser, frodaParser, fedeltaParser]

/** The named format whose header heuristic matches, by family (`etoro-statement/account-activity` → `etoro-statement`). */
function familyOf(header: readonly unknown[]): NamedFormat | null {
  const hit = DETECTORS.find((d) => d.detect(header))
  return hit ? hit.id.split('/')[0] as NamedFormat : null
}

/** Sniffs a file's format from its header row (CSV) or its sheets (xlsx). Offline; reads at most the first line of a CSV. */
export async function detectNamedFile(file: NamedFile): Promise<DetectedFile> {
  if (looksLikePdf(file.bytes)) {
    const header = firstPageLines(await readPdfText(file.bytes))
    const hit = PDF_DETECTORS.find((d) => d.detect(header))
    return { format: hit ? hit.id as NamedFormat : null, container: 'pdf', header: hit ? header : [] }
  }
  if (looksLikeXlsx(file.bytes)) {
    const sheets = await readWorkbookSheets(file.bytes)
    // The header is the first row, or (FundingPartner) one of the first rows under a title.
    for (const sheet of sheets) {
      for (const row of sheet.rows.slice(0, 10)) {
        const format = familyOf(row)
        if (format) return { format, container: 'xlsx', header: row.map((c) => String(c ?? '')) }
      }
    }
    return { format: null, container: 'xlsx', header: [] }
  }
  const head = file.bytes.subarray(0, 64 * 1024)
  let text: string
  try {
    text = decodeImport(head, 'utf-8')
  } catch {
    text = decodeImport(head, 'cp1252')
  }
  const lines = text.replace(/^﻿/u, '').split(/\r\n|\n|\r/u).filter((l) => l.trim())
  const first = lines[0]?.startsWith('sep=') ? lines[1] : lines[0]
  if (!first) return { format: null, container: 'csv', header: [] }
  for (const delimiter of [';', ',', '\t']) {
    const header = splitHeader(first, delimiter)
    if (header.length < 3) continue
    const format = familyOf(header)
    if (format) return { format, container: 'csv', header }
  }
  return { format: null, container: 'csv', header: splitHeader(first, first.split(';').length > first.split(',').length ? ';' : ',') }
}

/** SaveLend puts the portfolio only in the file name: `transactions_<portfolio>_<from>-<to>.csv`. */
export function savelendPortfolioFromFileName(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/u, '').replace(/\.[^.]+$/u, '')
  const match = /^transactions_(.+?)_\d{4}-?\d{2}-?\d{2}/iu.exec(base)
  const name = match ? match[1]! : base.replace(/^savelend[-_ ]?/iu, '')
  return name || base
}

/** One account, portfolio or currency balance found in the file, to be mapped onto a Watchfloor account. */
export interface NamedSource {
  /** Stable key for the mapping: the source account ref, plus `|<currency>` for per-currency balances. */
  key: string
  ref: string
  currency?: string
  label: string
  /** Movements plus observations. */
  rows: number
  currencies: string[]
  from: string | null
  to: string | null
  /** Account type when the format tells (Avanza), configured or inferred. */
  accountType?: string
}

export interface NamedRunOptions {
  /** Owner names as Wise, PayPal and Revolut print them (own-account transfers). */
  ownNames?: readonly string[]
  /**
   * The day the files are imported (`YYYY-MM-DD`; default today, UTC). A period an export states is cut at the day
   * before (D-0031); an archived import passes the day it was first committed.
   */
  asOf?: string
}

export interface NamedRun {
  format: NamedFormat
  parserId: NamedFormat
  parserVersion: string
  result: NamedParseResult
  sources: NamedSource[]
  /**
   * Whole months the files list completely, per source account ref: the statement period of a PDF bank statement,
   * or for an export the period it states or else its rows' own date span (`exportCoverage`, D-0027, D-0031).
   */
  coverage?: { accountRef: string; from: string; to: string }[]
  /** Broker formats (Avanza, Montrose): month-end holdings per source account, rebuilt from the trades. */
  holdings?: AccountHoldings[]
}

/** Formats whose trades carry quantities per ISIN, so month-end holdings can be rebuilt from them. */
const HOLDING_FORMATS = new Set<NamedFormat>([AVANZA_PARSER_ID, MONTROSE_PARSER_ID])

/** Sources split by currency for formats whose balances are per currency inside one account. */
const PER_CURRENCY = new Set<NamedFormat>([WISE_PARSER_ID, PAYPAL_PARSER_ID, REVOLUT_PARSER_ID])

export function sourceKeyOf(format: NamedFormat, candidate: NamedCandidate): string {
  const currency = candidate.kind === 'movement' ? candidate.currency : candidate.unit
  return PER_CURRENCY.has(format) ? `${candidate.accountRef}|${currency}` : candidate.accountRef
}

const DAY_MS = 86_400_000
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const isDate = (date: string) => {
  const time = /^\d{4}-\d{2}-\d{2}$/u.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date
}

/** Where a file's stated period comes from (D-0031). */
export type PeriodEvidence = 'file name' | 'report year' | 'statement summary'

/** The period an export says it was made for, from its file name or its own summary (D-0031). */
export interface StatedPeriod { from: string; to: string; evidence: PeriodEvidence }

/**
 * The period a file name states: two dates (`YYYY-MM-DD` or `YYYYMMDD`, the first not after the second), as the
 * exports of Revolut (`account-statement_<from>_<to>_…`), Avanza (`transaktioner_<from>_<to>_…`), Wise
 * (`statement_<from>_<to>…`, and inside its yearly zip `statement_<balance id>_<currency>_<from>_<to>`) and SaveLend
 * (`transactions_<portfolio>_<from>-<to>`) name their files. For PayPal (`format`), a yearly activity report named
 * by its year (`Aktivitetsrapport_<year>`) states that calendar year. A name with any other number of dates states
 * nothing.
 *
 * Eight digits in a row are a date only when they are one (`12345678` is an id), and next to two dates written
 * with dashes a run of digits is an id even when it could be read as a date (`statement_20240115_SEK_<from>_<to>`).
 */
export function periodFromFileName(fileName: string, format?: NamedFormat): StatedPeriod | undefined {
  const base = fileName.replace(/^.*[\\/]/u, '').replace(/\.[^.]+$/u, '')
  const found = [...base.matchAll(/(?<!\d)(\d{4})(-?)(\d{2})\2(\d{2})(?!\d)/gu)]
    .map((m) => ({ date: `${m[1]}-${m[3]}-${m[4]}`, dashed: m[2] === '-' }))
  // A dashed date that is no date (30 Feb) means the name is not understood; a run of digits that is none is an id.
  if (found.some((d) => d.dashed && !isDate(d.date))) return undefined
  const valid = found.filter((d) => isDate(d.date))
  const dashed = valid.filter((d) => d.dashed)
  const dates = (valid.length > 2 && dashed.length === 2 ? dashed : valid).map((d) => d.date)
  if (dates.length === 2 && dates[0]! <= dates[1]!) return { from: dates[0]!, to: dates[1]!, evidence: 'file name' }
  if (dates.length || format !== PAYPAL_PARSER_ID) return undefined
  const year = /aktivitetsrapport\D{0,3}(\d{4})(?!\d)/iu.exec(base)?.[1]
  return year && Number(year) >= 1990 ? { from: `${year}-01-01`, to: `${year}-12-31`, evidence: 'report year' } : undefined
}

/** How far a row may fall outside a stated period (a payment booked a few days after the export's last day). */
const PERIOD_SLACK_DAYS = 7

export interface ExportCoverageOptions {
  /** Per file (same order as the parse results), the period the export states, if any. */
  periods?: readonly (StatedPeriod | undefined)[]
  /** The day the files were imported: a stated period is never taken to reach it (the export cannot list later rows). */
  asOf?: string
}

/**
 * Whole months an export provably lists completely (D-0027, D-0031). An export lists every transaction of the
 * period it was made for. That period is the one the export states (its file name or its summary, `periods`) when
 * it states one, and else at least the file's first to last row, for every account or currency the file names (the
 * file names them, so they were part of the export). A stated period counts months without rows too; it is cut at
 * the day before `asOf`, and ignored when the file has rows more than a week outside it (the name does not describe
 * the file). A file without rows names no account: its stated period counts for the import's only account, when
 * the import has just one. Files of one import whose spans overlap or meet are one export (the per-currency files of
 * Wise and Revolut, yearly files); a gap between files stays unknown. Only whole calendar months count. A running
 * balance that does not follow, or a history the parser finds incomplete, means rows are missing: then nothing is
 * claimed.
 */
export function exportCoverage(
  perFile: readonly NamedParseResult[], warnings: readonly ImportWarning[], options: ExportCoverageOptions = {},
): StatementCoverage[] {
  if (warnings.some((w) => w.code === 'balance-break' || w.code === 'partial-history')) return []
  const refsOf = (file: NamedParseResult) => new Set(file.candidates.filter((c) => c.kind === 'movement').map((c) => c.accountRef))
  const allRefs = new Set(perFile.flatMap((file) => [...refsOf(file)]))
  const lastDay = options.asOf ? addDays(options.asOf, -1) : undefined
  const spans = new Map<string, { from: string; to: string }[]>()
  for (const [index, file] of perFile.entries()) {
    const dates = file.candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement').map((m) => m.date).sort()
    let span = dates.length ? { from: dates[0]!, to: dates.at(-1)! } : undefined
    const stated = options.periods?.[index]
    if (stated) {
      const to = lastDay && lastDay < stated.to ? lastDay : stated.to
      const fits = !span || (span.from >= addDays(stated.from, -PERIOD_SLACK_DAYS) && span.to <= addDays(stated.to, PERIOD_SLACK_DAYS))
      if (fits && stated.from <= to) {
        span = span ? { from: span.from < stated.from ? span.from : stated.from, to: span.to > to ? span.to : to } : { from: stated.from, to }
      }
    }
    if (!span) continue
    const refs = refsOf(file)
    for (const ref of refs.size ? refs : allRefs.size === 1 ? allRefs : []) {
      const list = spans.get(ref)
      if (list) list.push({ ...span })
      else spans.set(ref, [{ ...span }])
    }
  }
  const out: StatementCoverage[] = []
  for (const [accountRef, list] of [...spans].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => a.from.localeCompare(b.from))
    const merged: { from: string; to: string }[] = []
    for (const span of list) {
      const last = merged.at(-1)
      if (last && span.from <= addDays(last.to, 1)) { if (span.to > last.to) last.to = span.to } else merged.push({ ...span })
    }
    for (const span of merged) {
      const months = wholeMonths(span.from, span.to)
      if (months) out.push({ accountRef, ...months })
    }
  }
  return out
}

function merge(results: NamedParseResult[], parserId: NamedFormat, parserVersion: string, pairPrefix?: string): NamedParseResult {
  const candidates = results.flatMap((r) => r.candidates)
  if (pairPrefix) pairTransfers(candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement'), pairPrefix)
  const rows = results.reduce((n, r) => n + r.summary.rows, 0)
  const skipped = results.reduce((n, r) => n + r.summary.skipped, 0)
  return { parserId, parserVersion, candidates, warnings: results.flatMap((r) => r.warnings), summary: summarize(candidates, rows, skipped) }
}

/** Runs a named parser over one or more files of the same format and lists the source accounts found. */
export async function runNamedImport(format: NamedFormat, files: readonly NamedFile[], options: NamedRunOptions = {}): Promise<NamedRun> {
  if (!files.length) throw new ImportParseError('No file')
  let result: NamedParseResult
  let avanzaAccounts: AvanzaAccountSummary[] = []
  let montroseAccounts: MontroseAccountSummary[] = []
  let coverage: NamedRun['coverage']
  /** Each file parsed on its own, for `exportCoverage` (the files of a joint parse are parsed again one by one). */
  let perFile: NamedParseResult[] = []
  /** Per file, the period it states (`periodFromFileName`, or eToro's account summary). */
  const periods: (StatedPeriod | undefined)[] = files.map((f) => periodFromFileName(f.fileName, format))
  const labels = new Map<string, string>()
  switch (format) {
    case AVANZA_PARSER_ID: {
      const parsed = files.map((f) => parseAvanzaTransactions(f.bytes))
      avanzaAccounts = parsed.flatMap((p) => p.accounts)
      result = files.length === 1 ? parsed[0]! : merge(parsed, format, AVANZA_PARSER_VERSION, 'avanza')
      perFile = parsed
      for (const a of avanzaAccounts) labels.set(a.accountRef, `Account ${a.number}`)
      break
    }
    case SAVELEND_PARSER_ID: {
      const portfolios = files.map((f) => ({ portfolio: savelendPortfolioFromFileName(f.fileName), input: f.bytes }))
      const refs = portfolios.map((p) => savelendAccountRef(p.portfolio))
      if (new Set(refs).size !== refs.length) throw new ImportParseError('Two files name the same SaveLend portfolio')
      result = parseSavelendTransactions(portfolios)
      perFile = portfolios.length === 1 ? [result] : portfolios.map((p) => parseSavelendTransactions([p]))
      for (const p of portfolios) labels.set(savelendAccountRef(p.portfolio), `Portfolio ${p.portfolio}`)
      break
    }
    case WISE_PARSER_ID: {
      const own = { ownNames: options.ownNames ?? [] }
      result = parseWiseStatements(files.map((f) => f.bytes), own)
      perFile = files.length === 1 ? [result] : files.map((f) => parseWiseStatements([f.bytes], own))
      break
    }
    case PAYPAL_PARSER_ID: {
      const parsed = files.map((f) => parsePaypalActivity(f.bytes, { ownNames: options.ownNames ?? [] }))
      result = files.length === 1 ? parsed[0]! : merge(parsed, format, PAYPAL_PARSER_VERSION)
      perFile = parsed
      break
    }
    case ETORO_PARSER_ID: {
      const parsed: NamedParseResult[] = []
      for (const f of files) {
        if (!looksLikeXlsx(f.bytes)) throw new ImportParseError('The eToro statement is an .xlsx workbook')
        parsed.push(parseEtoroStatement(etoroInputFromSheets(await readWorkbookSheets(f.bytes))))
      }
      parsed.forEach((p, i) => {
        const s = (p as EtoroParseResult).summaryValues
        if (s?.startDate && s.endDate && s.startDate <= s.endDate) periods[i] = { from: s.startDate, to: s.endDate, evidence: 'statement summary' }
      })
      result = parsed.length === 1 ? parsed[0]! : merge(parsed, format, ETORO_PARSER_VERSION)
      perFile = parsed
      break
    }
    case MONTROSE_PARSER_ID: {
      const parsed = files.map((f) => parseMontroseTransactions(f.bytes))
      montroseAccounts = parsed.flatMap((p) => p.accounts)
      result = files.length === 1 ? parsed[0]! : merge(parsed, format, MONTROSE_PARSER_VERSION, 'montrose')
      perFile = parsed
      for (const a of montroseAccounts) labels.set(a.accountRef, `Account ${a.number}`)
      break
    }
    case KAMEO_PARSER_ID:
      result = parseKameoTransactions(files.map((f) => f.bytes))
      perFile = files.length === 1 ? [result] : files.map((f) => parseKameoTransactions([f.bytes]))
      break
    case FUNDINGPARTNER_PARSER_ID: {
      const sheets = []
      for (const f of files) {
        if (!looksLikeXlsx(f.bytes)) throw new ImportParseError('The FundingPartner export is an .xlsx workbook')
        const workbook = await readWorkbookSheets(f.bytes)
        const sheet = workbook.find((s) => s.rows.slice(0, 10).some((r) => fundingpartnerParser.detect(r)))
        if (!sheet) throw new ImportParseError(`${f.fileName}: no FundingPartner transactions sheet`)
        sheets.push(sheet.rows)
      }
      result = parseFundingpartnerTransactions(sheets)
      perFile = sheets.length === 1 ? [result] : sheets.map((s) => parseFundingpartnerTransactions([s]))
      break
    }
    case REVOLUT_PARSER_ID: {
      const parsed = parseRevolutStatements(files.map((f) => f.bytes), { ownNames: options.ownNames ?? [] })
      for (const b of parsed.balances) if (b.product) labels.set(b.accountRef, `${NAMED_FORMAT_INFO[format].institution} ${b.product}`)
      result = parsed
      perFile = files.length === 1 ? [parsed] : files.map((f) => parseRevolutStatements([f.bytes], { ownNames: options.ownNames ?? [] }))
      break
    }
    case SKANDIA_PARSER_ID: case NORTHMILL_PARSER_ID: case LANSFORSAKRINGAR_PARSER_ID: case FRODA_PARSER_ID: case FEDELTA_PARSER_ID: {
      const texts = await readStatementPdfs(files, NAMED_FORMAT_INFO[format].label)
      const own = { ownNames: options.ownNames ?? [] }
      const parsed: BankStatementResult = format === SKANDIA_PARSER_ID ? parseSkandiaStatements(texts, own)
        : format === NORTHMILL_PARSER_ID ? parseNorthmillStatements(texts, own)
          : format === LANSFORSAKRINGAR_PARSER_ID ? parseLansforsakringarStatements(texts, own)
            : parseFrodaStatements(texts, format)
      for (const s of parsed.statements) labels.set(s.accountRef, s.label)
      coverage = parsed.coverage
      result = parsed
      break
    }
    default:
      throw new ImportParseError('Unknown format')
  }
  coverage ??= exportCoverage(perFile, result.warnings, { periods, asOf: options.asOf ?? new Date().toISOString().slice(0, 10) })
  const info = NAMED_FORMAT_INFO[format]
  const sources = new Map<string, NamedSource>()
  for (const c of result.candidates) {
    const key = sourceKeyOf(format, c)
    const currency = c.kind === 'movement' ? c.currency : c.scope === 'position' ? undefined : c.unit
    const date = c.kind === 'movement' ? c.date : c.effectiveDate
    let source = sources.get(key)
    if (!source) {
      const perCurrency = PER_CURRENCY.has(format)
      source = {
        key, ref: c.accountRef, ...(perCurrency && currency ? { currency } : {}),
        label: perCurrency ? `${labels.get(c.accountRef) ?? info.institution} ${currency}`
          : labels.get(c.accountRef) ?? `${info.institution} ${c.accountRef.replace(/^[^:]*:/u, '')}`,
        rows: 0, currencies: [], from: null, to: null,
      }
      const broker = avanzaAccounts.find((a) => a.accountRef === c.accountRef) ?? montroseAccounts.find((a) => a.accountRef === c.accountRef)
      if (broker) source.accountType = broker.type
      sources.set(key, source)
    }
    source.rows += 1
    if (currency && !source.currencies.includes(currency)) source.currencies.push(currency)
    if (!source.from || date < source.from) source.from = date
    if (!source.to || date > source.to) source.to = date
  }
  for (const s of sources.values()) s.currencies.sort()
  const holdings = HOLDING_FORMATS.has(format)
    ? monthEndHoldings(result.candidates.filter((c): c is NamedMovementCandidate => c.kind === 'movement'),
      result.summary.dateRange ? { to: result.summary.dateRange.to } : {})
    : undefined
  return {
    format, parserId: format, parserVersion: result.parserVersion, result,
    sources: [...sources.values()].sort((a, b) => a.key.localeCompare(b.key)),
    ...(coverage ? { coverage } : {}),
    ...(holdings ? { holdings } : {}),
  }
}
