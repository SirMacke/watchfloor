import {
  accountModeAt, accountPockets, commitImport, createEntity, ensurePocket, existingFingerprints, findCompanyByName, findImportFile, getAccount,
  getEntity, getImportFile, insertLoanBookStatements, insertPrices, listImportFiles, recordCoverage, setImportArchive,
  statementLinesFor, type Database, type ImportCommit,
} from '@watchfloor/db'
import {
  decodeImport, IMPORT_LIMITS, ImportParseError, parseCsv, parseSie4, type CsvColumns, type CsvConfig, type NamedFile, type Sie4Result,
} from '@watchfloor/importers'
import { classifyImported, contentHash } from '@watchfloor/domain'
import type {
  ArchiveCoverageResponse, ArchiveListResponse, NamedImportPreview, NamedImportResult, NamedOptions, ReparseResponse,
} from '../../shared/types/imports'
import type {
  CsvOptions, ImportCommitRequest, ImportPreview, ImportRequest, ImportResult, InspectResponse, SieOptions,
} from '../../shared/types/write'
import { audit, closePolicy, localDate, type WriteContext, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import { archiveConfig, archivedFiles, loadArchive, sha256, storeArchive, type ArchivePayload } from './imports-archive'
import { fileBytes, parseError } from './imports-files'
import { applyLinks, coverageOfFiles, importLabel, namedArchivePayload, namedOptions, namedRequest, prepareNamed } from './imports-named'
import * as v from './validate'

/**
 * Import pipeline (plan §6): upload → parse offline → preview → approve → commit idempotently.
 * The server keeps no state between steps: preview and commit both re-parse the uploaded bytes, and the commit
 * must carry the preview's token, which binds the approval to the same file and options.
 * Every commit archives the raw file(s) encrypted (`imports-archive.ts`); `archiveId` in place of the file
 * re-parses an archived import. Named formats (Avanza, Montrose, SaveLend, Kameo, FundingPartner, Wise, PayPal,
 * Revolut, eToro) live in `imports-named.ts`.
 */
const SOURCE_SCOPE = { csv: 'csv', sie4: 'sie4' } as const
const PARSER_ID = { csv: 'generic-csv', sie4: 'sie4' } as const

// ─── Inspect (CSV column mapping) ────────────────────────────────────────────

function splitLine(line: string, delimiter: string) {
  const cells: string[] = []
  let cell = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i++ } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) { cells.push(cell.trim()); cell = '' } else cell += ch
  }
  cells.push(cell.trim())
  return cells
}

/** POST /api/imports/inspect — header columns and a few rows of a CSV, for the mapping step. Writes nothing. */
export const inspectHandler: WriteHandler<InspectResponse> = async (ctx) => {
  const body = v.object(ctx.body, ['fileName', 'content', 'encoding'])
  const bytes = fileBytes(body, IMPORT_LIMITS.bytes)
  const requested = v.optOneOf(body, 'encoding', ['utf-8', 'latin1', 'cp1252'] as const)
  let decoded: ReturnType<typeof decodeCsv>
  try { decoded = decodeCsv(bytes, requested) } catch (error) {
    // Binary content (an unrecognised workbook, a PDF) is refused by the decoder for its NUL bytes.
    if (error instanceof ImportParseError && /NUL/u.test(error.message)) throw new WriteError(422, 'unreadable', UNREADABLE, 'content')
    return parseError(error)
  }
  const { text, encoding } = decoded
  const lines = text.split(/\r\n|\n|\r/).filter(line => line.trim()).slice(0, 6)
  if (!lines.length) throw new WriteError(422, 'parse', 'The file is empty', 'content')
  const delimiter = ([',', ';', '\t', '|'] as const).map(d => ({ d, n: splitLine(lines[0]!, d).length }))
    .sort((a, b) => b.n - a.n)[0]!.d
  const [header, ...rows] = lines.map(line => splitLine(line, delimiter))
  // A statement has a header row with at least two columns. Binary files (an unrecognised workbook, a PDF) and
  // plain notes stop here instead of reaching a mapping step with nothing to map.
  if (BINARY.test(text.slice(0, 4096)) || header!.filter(Boolean).length < 2) {
    throw new WriteError(422, 'unreadable', UNREADABLE, 'content')
  }
  return { delimiter, encoding, columns: header!, sample: rows.slice(0, 5) }
}

const BINARY = /[\u0000-\u0008\u000e-\u001f]/
const UNREADABLE = 'Not a statement we can read. Use a CSV with a header row, a SIE4 file or an export in a recognised format.'

/**
 * CSV text and the encoding that produced it. With no encoding requested, UTF-8 is tried first and a file that is
 * not valid UTF-8 is read as Windows-1252 (Swedish bank exports); inspect, preview and commit share this rule.
 */
export function decodeCsv(bytes: Uint8Array, requested?: 'utf-8' | 'latin1' | 'cp1252') {
  if (requested) return { text: decodeImport(bytes, requested), encoding: requested }
  try {
    return { text: decodeImport(bytes, 'utf-8'), encoding: 'utf-8' as const }
  } catch (error) {
    if (!(error instanceof ImportParseError) || !/decode/u.test(error.message)) throw error
    return { text: decodeImport(bytes, 'cp1252'), encoding: 'cp1252' as const }
  }
}

// ─── Preview and commit ──────────────────────────────────────────────────────

interface Prepared {
  preview: Omit<ImportPreview, 'token'>
  /** Builds the commit; may create pockets or the company entity, so it only runs on approval. */
  build: () => Promise<ImportCommit>
}

function csvOptions(raw: unknown): CsvOptions {
  const o = v.object(raw, ['accountId', 'mapping', 'encoding', 'dateFormat', 'numberFormat', 'signConvention', 'rowOrder', 'defaultCurrency'], 'csv')
  const m = v.object(o.mapping, ['date', 'amount', 'debit', 'credit', 'description', 'counterparty', 'currency', 'balance'], 'mapping')
  const col = (key: string) => v.optText(m, key, { max: 120 })
  const mapping = { date: v.text(m, 'date', { max: 120 }), amount: col('amount'), debit: col('debit'), credit: col('credit'),
    description: col('description'), counterparty: col('counterparty'), currency: col('currency'), balance: col('balance') }
  if (!mapping.amount && !(mapping.debit && mapping.credit)) throw new WriteError(400, 'required', 'Map an amount, or debit and credit', 'amount')
  if (mapping.amount && (mapping.debit || mapping.credit)) throw new WriteError(400, 'invalid', 'Map either amount or debit and credit', 'debit')
  return {
    accountId: v.id(o, 'accountId'), mapping: Object.fromEntries(Object.entries(mapping).filter(([, value]) => value)) as unknown as CsvOptions['mapping'],
    encoding: v.optOneOf(o, 'encoding', ['utf-8', 'latin1', 'cp1252'] as const),
    dateFormat: v.optOneOf(o, 'dateFormat', ['YYYY-MM-DD', 'DD.MM.YYYY', 'DD/MM/YYYY', 'YYYYMMDD'] as const),
    numberFormat: v.optOneOf(o, 'numberFormat', ['auto', 'swedish', 'decimal-dot'] as const),
    signConvention: v.optOneOf(o, 'signConvention', ['inflow-positive', 'outflow-positive'] as const),
    rowOrder: v.optOneOf(o, 'rowOrder', ['oldest-first', 'newest-first'] as const),
    defaultCurrency: v.optCurrency(o, 'defaultCurrency'),
  }
}

function sieOptions(raw: unknown): SieOptions {
  const o = v.object(raw, ['companyId', 'companyName', 'accountId', 'holderId', 'conditional', 'coveredThrough'], 'sie')
  return {
    companyId: v.optId(o, 'companyId'), companyName: v.optText(o, 'companyName', { max: 120 }), accountId: v.optId(o, 'accountId'),
    holderId: v.id(o, 'holderId'), conditional: v.bool(o, 'conditional', false), coveredThrough: v.optDate(o, 'coveredThrough'),
  }
}

async function prepareCsv(db: Database, bytes: Uint8Array, checksum: string, options: CsvOptions): Promise<Prepared> {
  const account = await getAccount(db, options.accountId)
  if (!account) throw notFound('Account', 'accountId')
  const pockets = await accountPockets(db, account.id)
  const { mapping } = options
  const columns = { date: mapping.date, description: mapping.description, counterparty: mapping.counterparty, currency: mapping.currency,
    balance: mapping.balance, ...(mapping.amount ? { amount: mapping.amount } : { debit: mapping.debit!, credit: mapping.credit! }) } as CsvColumns
  // No encoding in the request means "detect", exactly as the inspect step did for the sample rows.
  let encoding: CsvConfig['encoding']
  try { encoding = decodeCsv(bytes, options.encoding).encoding } catch (error) { return parseError(error) }
  const config: CsvConfig = { accountRef: account.id, columns, headerRow: 1, delimiter: 'auto', encoding,
    dateFormat: options.dateFormat, numberFormat: options.numberFormat ?? 'auto', signConvention: options.signConvention,
    rowOrder: options.rowOrder, defaultCurrency: options.defaultCurrency ?? pockets[0]?.currency ?? closePolicy().baseCurrency }
  let parsed: ReturnType<typeof parseCsv>
  try { parsed = parseCsv(bytes, config) } catch (error) { return parseError(error) }

  const movements = parsed.candidates.filter(c => c.kind === 'movement')
  const observations = parsed.candidates.filter(c => c.kind === 'observation')
  const [knownMovements, knownObservations] = await Promise.all([
    existingFingerprints(db, 'movement', account.id, 'import', SOURCE_SCOPE.csv, movements.map(m => m.fingerprint)),
    existingFingerprints(db, 'observation', account.id, 'import', SOURCE_SCOPE.csv, observations.map(o => o.sourceFingerprint)),
  ])
  const inFile = new Set(parsed.preview.duplicates.map(d => d.fingerprint))
  const preview: Prepared['preview'] = {
    parser: 'csv', checksum, alreadyImported: !!await findImportFile(db, checksum, PARSER_ID.csv),
    rows: parsed.preview.rows, dateRange: parsed.preview.dateRange,
    totals: parsed.preview.totals.map(t => ({ currency: t.currency, inflows: t.inflows, outflows: t.outflows, net: t.net })),
    counts: { movements: movements.length, observations: observations.length, statementLines: 0, contributions: 0 },
    duplicates: { existing: knownMovements.size + knownObservations.size, inFile: parsed.preview.duplicates.length },
    warnings: parsed.warnings.slice(0, 50),
    sample: movements.slice(0, 8).map(m => ({ date: m.date, text: m.description, amount: m.amount, currency: m.currency,
      duplicate: knownMovements.has(m.fingerprint) || inFile.has(m.fingerprint) })),
  }
  return {
    preview,
    build: async () => {
      const rows: NonNullable<ImportCommit['observations']> = []
      for (const o of observations) {
        // A single-currency account in total mode takes the end balance as its total; otherwise it is a pocket balance.
        const mode = await accountModeAt(db, account.id, o.effectiveDate) ?? 'total'
        const total = mode === 'total' && (pockets.length <= 1) && (!pockets[0] || pockets[0].currency === o.unit)
        const pocketId = total ? null : (await ensurePocket(db, account.id, o.unit)).pocket.id
        rows.push({ accountId: account.id, scope: total ? 'account_total' : 'pocket', pocketId, effectiveDate: o.effectiveDate,
          amount: o.amount ?? null, quantity: null, unit: o.unit, sourceKind: 'import', sourceScope: SOURCE_SCOPE.csv,
          sourceFingerprint: o.sourceFingerprint, parserVersion: parsed.parserVersion })
      }
      return {
        checksum, parser: PARSER_ID.csv, parserVersion: parsed.parserVersion, observations: rows,
        movements: movements.map(m => {
          const hinted = m.flowTypeHint ?? (Number(m.amount) >= 0 ? 'income' : 'spending')
          const description = m.description || '·'
          // Spending rules (category, or tax / own transfer / income); read time applies the same rules again.
          const rules = classifyImported({ flowType: hinted, amount: m.amount, description, counterparty: m.counterparty })
          const flowType = rules.flowType as typeof hinted
          return { accountId: account.id, effectiveDate: m.date, amount: m.amount, unit: m.currency, flowType,
            category: rules.category as 'unclassified' | null, description,
            counterparty: m.counterparty ?? null, classification: 'import', sourceKind: 'import' as const, sourceScope: SOURCE_SCOPE.csv,
            sourceFingerprint: m.fingerprint }
        }),
      }
    },
  }
}

const CONTRIBUTION_ACCOUNT = '2093'
const money = (n: number) => (Math.round(n * 1e6) / 1e6).toFixed(2)

/** Shareholder contributions from the file: the opening 2093 balance, then each voucher's net 2093 credit or debit. */
function contributionsOf(result: Sie4Result) {
  const events: { date: string, amount: number, evidence: string }[] = []
  const firstYear = [...result.company.fiscalPeriods].sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
  if (firstYear) {
    const opening = result.company.openingBalances.filter(b => b.year === firstYear.year && b.account.startsWith(CONTRIBUTION_ACCOUNT))
      .reduce((total, b) => total - Number(b.amount), 0)
    if (opening > 0) events.push({ date: firstYear.startDate, amount: opening, evidence: `SIE IB ${CONTRIBUTION_ACCOUNT}` })
  }
  for (const voucher of result.company.vouchers) {
    const net = voucher.transactions.filter(t => t.status === 'active' && t.account.startsWith(CONTRIBUTION_ACCOUNT))
      .reduce((total, t) => total - Number(t.amount), 0)
    if (Math.abs(net) >= 0.005) events.push({ date: voucher.date, amount: net, evidence: `SIE ${voucher.series}${voucher.number}` })
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.evidence.localeCompare(b.evidence))
  // Repayments (2093 debits) reduce the oldest outstanding contribution first.
  const contributions = events.filter(e => e.amount > 0).map(e => ({ ...e, repaid: 0 }))
  for (const repayment of events.filter(e => e.amount < 0)) {
    let left = -repayment.amount
    for (const c of contributions) {
      if (c.date > repayment.date || left <= 0) continue
      const take = Math.min(left, c.amount - c.repaid)
      c.repaid += take
      left -= take
    }
  }
  return contributions
}

async function prepareSie(db: Database, bytes: Uint8Array, checksum: string, options: SieOptions): Promise<Prepared> {
  const holder = await getEntity(db, options.holderId)
  if (!holder || holder.kind !== 'person') throw notFound('Holder', 'holderId')
  const account = options.accountId ? await getAccount(db, options.accountId) : undefined
  if (options.accountId && (!account || account.reportingClass !== 'company')) throw notFound('Company account', 'accountId')
  let parsed: Sie4Result
  try {
    parsed = parseSie4(bytes, { accountRef: account?.id ?? 'sie4', coverageThrough: options.coveredThrough ? { 0: options.coveredThrough } : undefined,
      accountMappings: { [CONTRIBUTION_ACCOUNT]: { conditionalContribution: options.conditional } } })
  } catch (error) { return parseError(error) }
  const { metadata } = parsed.company

  let company = options.companyId ? await getEntity(db, options.companyId) : undefined
  if (options.companyId && (!company || company.kind !== 'company')) throw notFound('Company', 'companyId')
  const companyName = company?.name ?? options.companyName ?? metadata.companyName ?? 'Company'
  if (!company && !options.companyName) {
    // Without an explicit company, reuse an existing company entity of the same name.
    company = await findCompanyByName(db, companyName)
  }
  const warnings = [...parsed.warnings]
  // A year with only #IB/#UB/#RES (typically the `#RAR -1` block of the next year's file) has one year-end statement
  // whose P&L is the whole year. It is never stored as a month: that would put the year's result into its last month
  // and replace the monthly lines imported from that year's own file. Without any month-level year in the file, the
  // year-end balance sheet alone is kept, and only for a month the company has no lines for yet.
  const monthly = parsed.company.fiscalYears.some(fy => fy.basis === 'vouchers' || fy.basis === 'period-balances')
  const anchorMonths = parsed.company.fiscalYears.filter(fy => fy.basis === 'closing-balances').flatMap(fy => fy.months.map(m => `${m.month}-01`))
  const occupied = company && !monthly ? new Set((await statementLinesFor(db, company.id, anchorMonths)).map(l => l.periodMonth)) : new Set<string>()
  const statements = parsed.company.fiscalYears.flatMap(fy => {
    if (fy.basis !== 'closing-balances') return fy.months.map(m => ({ fy, m, yearEnd: false }))
    const kept = monthly ? [] : fy.months.filter(m => !occupied.has(`${m.month}-01`))
    if (kept.length < fy.months.length) {
      warnings.push({ code: 'year-balances-skipped', message: `Year ${fy.startDate.slice(0, 4)}: year-end balances only; no monthly statements stored` })
    }
    return kept.map(m => ({ fy, m, yearEnd: true }))
  }).sort((a, b) => a.m.month.localeCompare(b.m.month))
  const lines = statements.flatMap(({ fy, m, yearEnd }) => {
    const reconciled = m.coverage === 'covered' && fy.reconciliation.closingBalances.status === 'matched' && m.month === fy.endDate.slice(0, 7)
    const byKey = new Map<string, { basAccount: string, label: string, section: string, amount: number }>()
    for (const section of yearEnd ? m.balanceSheet.sections : [...m.balanceSheet.sections, ...m.profitAndLoss.sections]) {
      for (const line of section.accounts) {
        // Derived lines (the result not yet transferred to 2099) have no account; key them by section.
        const key = line.account ?? `${section.id}*`
        const prior = byKey.get(key)
        byKey.set(key, { basAccount: key, label: line.name, section: section.id, amount: (prior?.amount ?? 0) + Number(line.amount) })
      }
    }
    return [...byKey.values()].map(l => ({ periodMonth: `${m.month}-01`, basAccount: l.basAccount, label: l.label, section: l.section,
      amount: money(l.amount), unit: metadata.currency, complete: m.coverage === 'covered', reconciled }))
  })
  const contributions = contributionsOf(parsed)
  const candidates = account ? parsed.candidates : []
  const known = account
    ? await existingFingerprints(db, 'observation', account.id, 'import', SOURCE_SCOPE.sie4, candidates.map(c => c.sourceFingerprint))
    : new Set<string>()
  const stored = company ? await statementLinesFor(db, company.id, [...new Set(lines.map(l => l.periodMonth))]) : []
  const storedKeys = new Map(stored.map(l => [l.periodMonth + '|' + l.basAccount, l]))
  const unchangedLines = lines.filter(l => {
    const s = storedKeys.get(l.periodMonth + '|' + l.basAccount)
    return s && Number(s.amount) === Number(l.amount) && s.label === l.label && s.section === l.section
  }).length
  const first = statements[0], last = statements.at(-1)
  const preview: Prepared['preview'] = {
    parser: 'sie4', checksum, alreadyImported: !!await findImportFile(db, checksum, PARSER_ID.sie4),
    rows: parsed.company.vouchers.length, dateRange: first && last ? { from: first.m.periodStart, to: last.m.asOfDate } : null,
    totals: [], warnings: warnings.slice(0, 50),
    counts: { movements: 0, observations: candidates.length, statementLines: lines.length, contributions: contributions.length },
    duplicates: { existing: known.size + unchangedLines, inFile: 0 },
    sample: [],
    months: statements.map(({ m }) => ({ month: m.month, coverage: m.coverage, result: m.profitAndLoss.result, equity: m.balanceSheet.equity,
      difference: m.balanceSheet.difference })),
    company: { name: companyName, id: company?.id ?? null },
  }
  return {
    preview,
    build: async () => {
      const companyId = company?.id ?? (await createEntity(db, { name: companyName, kind: 'company' })).id
      return {
        checksum, parser: PARSER_ID.sie4, parserVersion: parsed.parserVersion,
        statement: { companyEntityId: companyId, lines: lines.map(l => ({ ...l, companyEntityId: companyId })) },
        contributions: contributions.map(c => ({ companyEntityId: companyId, holderEntityId: holder.id, effectiveDate: c.date,
          conditional: options.conditional, amount: money(c.amount), repaidAmount: options.conditional ? money(c.repaid) : '0',
          unit: metadata.currency, evidence: c.evidence })),
        observations: account ? candidates.map(c => ({ accountId: account.id, scope: 'account_total' as const, effectiveDate: c.effectiveDate,
          amount: c.amount ?? null, quantity: null, unit: c.unit, sourceKind: 'import' as const, sourceScope: SOURCE_SCOPE.sie4,
          sourceFingerprint: c.sourceFingerprint, parserVersion: parsed.parserVersion })) : [],
      }
    },
  }
}

async function prepareFrom(db: Database, parser: 'csv' | 'sie4', bytes: Uint8Array, rawOptions: unknown) {
  const checksum = sha256(bytes)
  const options = parser === 'csv' ? csvOptions(rawOptions) : sieOptions(rawOptions)
  const token = contentHash({ parser, checksum, options: JSON.parse(JSON.stringify(options)) }).slice(0, 32)
  const prepared = parser === 'csv'
    ? await prepareCsv(db, bytes, checksum, options as CsvOptions)
    : await prepareSie(db, bytes, checksum, options as SieOptions)
  return { token, checksum, options, prepared }
}

/** The archived payload of an import, checked against its `import_file` row. */
async function archivedPayload(db: Database, importId: string) {
  const file = await getImportFile(db, importId)
  if (!file) throw notFound('Import', 'archiveId')
  if (!file.archivedPath) throw new WriteError(404, 'not_archived', 'This import has no archived file', 'archiveId')
  return { file, payload: loadArchive(file.archivedPath, file.checksum) }
}
const payloadFiles = (payload: ArchivePayload): NamedFile[] =>
  payload.files.map(f => ({ fileName: f.fileName, bytes: new Uint8Array(Buffer.from(f.content, 'base64')) }))

async function prepare(ctx: WriteContext, allowed: readonly string[]) {
  const body = v.object(ctx.body, [...allowed, 'archiveId'])
  const parser = v.oneOf(body, 'parser', ['csv', 'sie4'] as const)
  if ((parser === 'csv' ? body.sie : body.csv) !== undefined) throw new WriteError(400, 'unknown_field', 'Options for another parser', parser === 'csv' ? 'sie' : 'csv')
  let file: NamedFile
  if (body.archiveId !== undefined) {
    const { payload } = await archivedPayload(ctx.db, v.id(body, 'archiveId'))
    if (payload.parser !== parser || payload.files.length !== 1) throw new WriteError(409, 'changed', 'The archived import used another format', 'parser')
    file = payloadFiles(payload)[0]!
  } else {
    file = { fileName: v.text(body, 'fileName', { max: 255 }), bytes: fileBytes(body, parser === 'csv' ? IMPORT_LIMITS.bytes : IMPORT_LIMITS.sieBytes) }
  }
  const { token, checksum, options, prepared } = await prepareFrom(ctx.db, parser, file.bytes, parser === 'csv' ? body.csv : body.sie)
  return { body, token, prepared, parser, checksum, options, file }
}

/** Stores the raw file(s) encrypted and records the path on the import, unless an earlier commit already did. */
async function archiveImport(db: Database, importId: string, checksum: string, payload: ArchivePayload, config: ReturnType<typeof archiveConfig>) {
  const file = await getImportFile(db, importId)
  if (file?.archivedPath) return false
  const stored = storeArchive(checksum, payload, config)
  await setImportArchive(db, importId, stored.path, stored.keyVersion)
  return true
}

/** POST /api/imports/preview — parse and compare with stored data. Writes nothing. */
export const previewHandler: WriteHandler<ImportPreview> = async (ctx) => {
  const { token, prepared } = await prepare(ctx, ['fileName', 'content', 'parser', 'csv', 'sie'] satisfies (keyof ImportRequest)[])
  return { token, ...prepared.preview }
}

/** POST /api/imports — commit an approved preview. Committing the same file again inserts nothing. */
export const commitHandler: WriteHandler<ImportResult> = async (ctx) => {
  const { body, token, prepared, parser, checksum, options, file } =
    await prepare(ctx, ['fileName', 'content', 'parser', 'csv', 'sie', 'token'] satisfies (keyof ImportCommitRequest)[])
  if (v.text(body, 'token', { max: 64 }) !== token) throw new WriteError(409, 'changed', 'The file or options changed since the preview', 'token')
  // Refuse before writing anything when the archive cannot be written (no master key in production).
  const config = archiveConfig()
  const commit = await prepared.build()
  const result = await commitImport(ctx.db, commit)
  await archiveImport(ctx.db, result.importId, checksum, { format: 'watchfloor-archive-1', parser, parserId: commit.parser,
    parserVersion: commit.parserVersion, options, files: archivedFiles([file]) }, config)
  await audit(ctx, result.reused ? 'import.recommitted' : 'import.committed', result.importId)
  return { importId: result.importId, inserted: result.inserted, updated: result.updated, duplicates: result.duplicates }
}

// ─── Named formats ───────────────────────────────────────────────────────────

async function prepareNamedRequest(ctx: WriteContext, allowed: string[]) {
  const body = v.object(ctx.body, allowed)
  const { options, files } = namedRequest(body)
  let list: NamedFile[] | null = files
  if (!list) {
    const { payload } = await archivedPayload(ctx.db, v.id(body, 'archiveId'))
    if (payload.parser !== 'named' || (payload.options as NamedOptions | undefined)?.format !== options.format) {
      throw new WriteError(409, 'changed', 'The archived import used another format', 'named')
    }
    list = payloadFiles(payload)
  }
  return { body, options, prepared: await prepareNamed(ctx, list, options) }
}

/** POST /api/imports/named/preview — parse, map and compare with stored data. Writes nothing. */
export const namedPreviewHandler: WriteHandler<NamedImportPreview> = async (ctx) => {
  const { prepared } = await prepareNamedRequest(ctx, ['files', 'archiveId', 'named'])
  return { token: prepared.token, ...prepared.preview }
}

/** POST /api/imports/named — commit an approved named preview: rows, reconstructed values, transfer links, archive. */
export const namedCommitHandler: WriteHandler<NamedImportResult> = async (ctx) => {
  const { body, options, prepared } = await prepareNamedRequest(ctx, ['files', 'archiveId', 'named', 'token'])
  if (v.text(body, 'token', { max: 64 }) !== prepared.token) throw new WriteError(409, 'changed', 'The files or mapping changed since the preview', 'token')
  const config = archiveConfig()
  const built = await prepared.build()
  const result = await commitImport(ctx.db, built.commit)
  const rebuilt = built.reconstructed.length
    ? await commitImport(ctx.db, { ...built.commit, movements: [], observations: built.reconstructed })
    : null
  const held = built.positions.length
    ? await commitImport(ctx.db, { ...built.commit, movements: [], observations: built.positions })
    : null
  const priced = await insertPrices(ctx.db, built.prices)
  const booked = await insertLoanBookStatements(ctx.db, built.loanBook)
  const linked = await applyLinks(ctx.db, built.links)
  await recordCoverage(ctx.db, built.coverage)
  await archiveImport(ctx.db, result.importId, prepared.checksum, namedArchivePayload(prepared, options, built.commit.parserVersion), config)
  await audit(ctx, result.reused ? 'import.recommitted' : 'import.committed', result.importId)
  // Legs grouped at insert count only when they were new; legs linked to stored movements are counted by applyLinks.
  const grouped = result.inserted.movements ? built.commit.movements?.filter(m => m.transferGroup).length ?? 0 : 0
  return {
    importId: result.importId, inserted: result.inserted, updated: result.updated,
    duplicates: result.duplicates + (rebuilt?.duplicates ?? 0) + (held?.duplicates ?? 0),
    linked: grouped + linked, reconstructed: rebuilt?.inserted.observations ?? 0,
    holdings: held?.inserted.observations ?? 0, prices: priced.inserted, loanBook: booked.inserted, archived: true,
  }
}

// ─── Archive ─────────────────────────────────────────────────────────────────

/** GET /api/imports/archive — committed imports, newest first, with their archive state. */
export const archiveListHandler: WriteHandler<ArchiveListResponse> = async (ctx) => ({
  imports: (await listImportFiles(ctx.db, 50)).map(f => ({ id: f.id, parser: f.parser, label: importLabel(f.parser), parserVersion: f.parserVersion,
    createdAt: new Date(f.createdAt).toISOString(), archived: !!f.archivedPath, keyVersion: f.keyVersion })),
})

/**
 * POST /api/imports/archive/reparse — decrypt an archived import and run its parser again with the stored
 * options. Returns those options and a fresh preview; committing it with `archiveId` is the usual commit.
 */
export const reparseHandler: WriteHandler<ReparseResponse> = async (ctx) => {
  const body = v.object(ctx.body, ['importId'])
  const importId = v.id(body, 'importId')
  const { payload } = await archivedPayload(ctx.db, importId)
  const fileNames = payload.files.map(f => f.fileName)
  if (payload.parser === 'named') {
    const options = namedOptions(payload.options)
    const prepared = await prepareNamed(ctx, payloadFiles(payload), options)
    return { importId, parser: 'named', fileNames, options, preview: { token: prepared.token, ...prepared.preview } }
  }
  const parser = payload.parser === 'sie4' ? 'sie4' : 'csv'
  const { token, options, prepared } = await prepareFrom(ctx.db, parser, payloadFiles(payload)[0]!.bytes, payload.options)
  return { importId, parser, fileNames, options, preview: { token, ...prepared.preview } }
}

/**
 * POST /api/imports/archive/coverage — the complete months (cash-flow coverage, D-0027, D-0031) of every archived
 * named import, from its parser run again on the archived files (with their names, which may state the export's
 * period) and the stored mapping, as of the day the import was first committed. Writes nothing unless
 * `{ "apply": true }`, which records them (a month range already recorded is kept once). Nothing else is imported
 * again. For imports committed before their format recorded coverage.
 */
export const archiveCoverageHandler: WriteHandler<ArchiveCoverageResponse> = async (ctx) => {
  const apply = v.bool(v.object(ctx.body ?? {}, ['apply']), 'apply', false)
  const imports: ArchiveCoverageResponse['imports'] = []
  const rows: { accountId: string, from: string, to: string, evidence: string }[] = []
  for (const file of await listImportFiles(ctx.db, 10_000)) {
    if (!file.archivedPath || file.parser === 'generic-csv' || file.parser === 'sie4') continue
    const entry: ArchiveCoverageResponse['imports'][number] = { importId: file.id, label: importLabel(file.parser), months: [] }
    imports.push(entry)
    try {
      const payload = loadArchive(file.archivedPath, file.checksum)
      if (payload.parser !== 'named') { entry.error = 'Not a named-format import'; continue }
      const found = await coverageOfFiles(ctx.db, payloadFiles(payload), namedOptions(payload.options), file.id, localDate(new Date(file.createdAt)))
      for (const c of found) {
        entry.months.push({ account: c.account, from: c.from.slice(0, 7), to: c.to.slice(0, 7) })
        rows.push({ accountId: c.accountId, from: c.from, to: c.to, evidence: c.evidence })
      }
    } catch (error) {
      // The archive key, a changed format or a file the parser now refuses: report it, go on with the others.
      entry.error = error instanceof WriteError ? error.body.message : 'The archived files could not be read'
    }
  }
  if (apply && rows.length) {
    await recordCoverage(ctx.db, rows)
    await audit(ctx, 'import.coverage', null)
  }
  return { applied: apply && rows.length > 0, imports }
}
