import { ImportParseError, decodeImport } from '../shared.js'
import { AVANZA_PARSER_ID, AVANZA_PARSER_VERSION, avanzaParser, parseAvanzaTransactions } from './avanza.js'
import type { AvanzaAccountSummary } from './avanza.js'
import { pairTransfers, summarize } from './common.js'
import type { NamedCandidate, NamedMovementCandidate, NamedParseResult } from './common.js'
import { ETORO_PARSER_ID, ETORO_PARSER_VERSION, etoroActivityParser, parseEtoroStatement } from './etoro.js'
import { PAYPAL_PARSER_ID, PAYPAL_PARSER_VERSION, parsePaypalActivity, paypalParser } from './paypal.js'
import { SAVELEND_PARSER_ID, SAVELEND_PARSER_VERSION, parseSavelendTransactions, savelendAccountRef, savelendParser } from './savelend.js'
import { WISE_PARSER_ID, WISE_PARSER_VERSION, parseWiseStatements, wiseParser } from './wise.js'
import { etoroInputFromSheets, looksLikeXlsx, readWorkbookSheets } from './xlsx.js'

/** Named file formats the import wizard can run end to end. */
export const NAMED_FORMATS = [AVANZA_PARSER_ID, SAVELEND_PARSER_ID, WISE_PARSER_ID, PAYPAL_PARSER_ID, ETORO_PARSER_ID] as const
export type NamedFormat = typeof NAMED_FORMATS[number]

/** `ownNames`: the format recognises own-account transfers by the owner's name (`NamedRunOptions.ownNames`). */
export const NAMED_FORMAT_INFO: Record<NamedFormat, { label: string; institution: string; version: string; multiFile: boolean; ownNames?: boolean }> = {
  [AVANZA_PARSER_ID]: { label: 'Avanza transactions', institution: 'Avanza', version: AVANZA_PARSER_VERSION, multiFile: true },
  [SAVELEND_PARSER_ID]: { label: 'SaveLend transactions', institution: 'SaveLend', version: SAVELEND_PARSER_VERSION, multiFile: true },
  [WISE_PARSER_ID]: { label: 'Wise statement', institution: 'Wise', version: WISE_PARSER_VERSION, multiFile: true, ownNames: true },
  [PAYPAL_PARSER_ID]: { label: 'PayPal activity', institution: 'PayPal', version: PAYPAL_PARSER_VERSION, multiFile: true, ownNames: true },
  [ETORO_PARSER_ID]: { label: 'eToro account statement', institution: 'eToro', version: ETORO_PARSER_VERSION, multiFile: true },
}

export interface NamedFile {
  fileName: string
  bytes: Uint8Array
}

export interface DetectedFile {
  /** Named format, or null for "use the generic CSV mapper" (or SIE4). */
  format: NamedFormat | null
  container: 'csv' | 'xlsx'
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

const DETECTORS = [avanzaParser, savelendParser, wiseParser, paypalParser, etoroActivityParser]

/** The named format whose header heuristic matches, by family (`etoro-statement/account-activity` → `etoro-statement`). */
function familyOf(header: readonly unknown[]): NamedFormat | null {
  const hit = DETECTORS.find((d) => d.detect(header))
  return hit ? hit.id.split('/')[0] as NamedFormat : null
}

/** Sniffs a file's format from its header row (CSV) or its sheets (xlsx). Offline; reads at most the first line of a CSV. */
export async function detectNamedFile(file: NamedFile): Promise<DetectedFile> {
  if (looksLikeXlsx(file.bytes)) {
    const sheets = await readWorkbookSheets(file.bytes)
    for (const sheet of sheets) {
      const format = familyOf(sheet.rows[0] ?? [])
      if (format) return { format, container: 'xlsx', header: (sheet.rows[0] ?? []).map((c) => String(c ?? '')) }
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
  /** Owner names as Wise and PayPal print them (own-account transfers). */
  ownNames?: readonly string[]
}

export interface NamedRun {
  format: NamedFormat
  parserId: NamedFormat
  parserVersion: string
  result: NamedParseResult
  sources: NamedSource[]
}

/** Sources split by currency for formats whose balances are per currency inside one account. */
const PER_CURRENCY = new Set<NamedFormat>([WISE_PARSER_ID, PAYPAL_PARSER_ID])

export function sourceKeyOf(format: NamedFormat, candidate: NamedCandidate): string {
  const currency = candidate.kind === 'movement' ? candidate.currency : candidate.unit
  return PER_CURRENCY.has(format) ? `${candidate.accountRef}|${currency}` : candidate.accountRef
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
  const labels = new Map<string, string>()
  switch (format) {
    case AVANZA_PARSER_ID: {
      const parsed = files.map((f) => parseAvanzaTransactions(f.bytes))
      avanzaAccounts = parsed.flatMap((p) => p.accounts)
      result = files.length === 1 ? parsed[0]! : merge(parsed, format, AVANZA_PARSER_VERSION, 'avanza')
      for (const a of avanzaAccounts) labels.set(a.accountRef, `Account ${a.number}`)
      break
    }
    case SAVELEND_PARSER_ID: {
      const portfolios = files.map((f) => ({ portfolio: savelendPortfolioFromFileName(f.fileName), input: f.bytes }))
      const refs = portfolios.map((p) => savelendAccountRef(p.portfolio))
      if (new Set(refs).size !== refs.length) throw new ImportParseError('Two files name the same SaveLend portfolio')
      result = parseSavelendTransactions(portfolios)
      for (const p of portfolios) labels.set(savelendAccountRef(p.portfolio), `Portfolio ${p.portfolio}`)
      break
    }
    case WISE_PARSER_ID:
      result = parseWiseStatements(files.map((f) => f.bytes), { ownNames: options.ownNames ?? [] })
      break
    case PAYPAL_PARSER_ID: {
      const parsed = files.map((f) => parsePaypalActivity(f.bytes, { ownNames: options.ownNames ?? [] }))
      result = files.length === 1 ? parsed[0]! : merge(parsed, format, PAYPAL_PARSER_VERSION)
      break
    }
    case ETORO_PARSER_ID: {
      const parsed: NamedParseResult[] = []
      for (const f of files) {
        if (!looksLikeXlsx(f.bytes)) throw new ImportParseError('The eToro statement is an .xlsx workbook')
        parsed.push(parseEtoroStatement(etoroInputFromSheets(await readWorkbookSheets(f.bytes))))
      }
      result = parsed.length === 1 ? parsed[0]! : merge(parsed, format, ETORO_PARSER_VERSION)
      break
    }
    default:
      throw new ImportParseError('Unknown format')
  }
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
        label: perCurrency ? `${info.institution} ${currency}` : labels.get(c.accountRef) ?? `${info.institution} ${c.accountRef.replace(/^[^:]*:/u, '')}`,
        rows: 0, currencies: [], from: null, to: null,
      }
      const avanza = avanzaAccounts.find((a) => a.accountRef === c.accountRef)
      if (avanza) source.accountType = avanza.type
      sources.set(key, source)
    }
    source.rows += 1
    if (currency && !source.currencies.includes(currency)) source.currencies.push(currency)
    if (!source.from || date < source.from) source.from = date
    if (!source.to || date > source.to) source.to = date
  }
  for (const s of sources.values()) s.currencies.sort()
  return {
    format, parserId: format, parserVersion: result.parserVersion, result,
    sources: [...sources.values()].sort((a, b) => a.key.localeCompare(b.key)),
  }
}
