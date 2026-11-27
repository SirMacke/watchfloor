import { createHash } from 'node:crypto'
import {
  accountModeAt, accountPockets, commitImport, createEntity, ensurePocket, existingFingerprints, findCompanyByName, findImportFile, getAccount,
  getEntity,
  statementLinesFor, type Database, type ImportCommit,
} from '@watchfloor/db'
import {
  decodeImport, IMPORT_LIMITS, ImportParseError, parseCsv, parseSie4, type CsvColumns, type CsvConfig, type Sie4Result,
} from '@watchfloor/importers'
import { contentHash } from '@watchfloor/domain'
import type {
  CsvOptions, ImportCommitRequest, ImportPreview, ImportRequest, ImportResult, InspectResponse, SieOptions,
} from '../../shared/types/write'
import { audit, closePolicy, type WriteContext, type WriteHandler } from './context'
import { notFound, WriteError } from './errors'
import * as v from './validate'

/**
 * Import pipeline (plan §6): upload → parse offline → preview → approve → commit idempotently.
 * The server keeps no state between steps: preview and commit both re-parse the uploaded bytes, and the commit
 * must carry the preview's token, which binds the approval to the same file and options.
 * Raw files are not stored yet (encrypted archiving is a later step); only the checksum is recorded.
 */
const SOURCE_SCOPE = { csv: 'csv', sie4: 'sie4' } as const
const PARSER_ID = { csv: 'generic-csv', sie4: 'sie4' } as const
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

function fileBytes(body: Record<string, unknown>, limit: number) {
  v.text(body, 'fileName', { max: 255 })
  const content = typeof body.content === 'string' ? body.content.replace(/\s+/g, '') : ''
  if (!content || !BASE64.test(content)) throw new WriteError(400, 'invalid_file', 'Expected the file as base64', 'content')
  if (content.length > Math.ceil(limit / 3) * 4) throw new WriteError(413, 'too_large', `Files are limited to ${limit / 1024 / 1024} MiB`, 'content')
  return new Uint8Array(Buffer.from(content, 'base64'))
}
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const parseError = (error: unknown): never => {
  if (error instanceof ImportParseError) throw new WriteError(422, 'parse', error.message, 'content')
  throw error
}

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
  const encoding = v.optOneOf(body, 'encoding', ['utf-8', 'latin1', 'cp1252'] as const)
  let text: string
  try {
    text = decodeImport(bytes, encoding ?? 'utf-8')
  } catch (error) {
    if (encoding || !(error instanceof ImportParseError)) return parseError(error)
    text = decodeImport(bytes, 'cp1252')
  }
  const lines = text.split(/\r\n|\n|\r/).filter(line => line.trim()).slice(0, 6)
  if (!lines.length) throw new WriteError(422, 'parse', 'The file is empty', 'content')
  const delimiter = ([',', ';', '\t', '|'] as const).map(d => ({ d, n: splitLine(lines[0]!, d).length }))
    .sort((a, b) => b.n - a.n)[0]!.d
  const [header, ...rows] = lines.map(line => splitLine(line, delimiter))
  return { delimiter, columns: header!, sample: rows.slice(0, 5) }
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
  const config: CsvConfig = { accountRef: account.id, columns, headerRow: 1, delimiter: 'auto', encoding: options.encoding ?? 'utf-8',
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
          const flowType = m.flowTypeHint ?? (Number(m.amount) >= 0 ? 'income' : 'spending')
          return { accountId: account.id, effectiveDate: m.date, amount: m.amount, unit: m.currency, flowType,
            category: flowType === 'spending' ? 'unclassified' as const : null, description: m.description || '·',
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

  const statements = parsed.company.fiscalYears.flatMap(fy => fy.months.map(m => ({ fy, m })))
  const lines = statements.flatMap(({ fy, m }) => {
    const reconciled = m.coverage === 'covered' && fy.reconciliation.closingBalances.status === 'matched' && m.month === fy.endDate.slice(0, 7)
    const byKey = new Map<string, { basAccount: string, label: string, section: string, amount: number }>()
    for (const section of [...m.balanceSheet.sections, ...m.profitAndLoss.sections]) {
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
  // Without an explicit company, reuse an existing company entity of the same name.
  if (!company && !options.companyName) {
    company = await findCompanyByName(db, companyName)
  }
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
    totals: [], warnings: parsed.warnings.slice(0, 50),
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

async function prepare(ctx: WriteContext, allowed: readonly string[]) {
  const body = v.object(ctx.body, allowed)
  const parser = v.oneOf(body, 'parser', ['csv', 'sie4'] as const)
  const bytes = fileBytes(body, parser === 'csv' ? IMPORT_LIMITS.bytes : IMPORT_LIMITS.sieBytes)
  const checksum = sha256(bytes)
  const options = parser === 'csv' ? csvOptions(body.csv) : sieOptions(body.sie)
  if ((parser === 'csv' ? body.sie : body.csv) !== undefined) throw new WriteError(400, 'unknown_field', 'Options for another parser', parser === 'csv' ? 'sie' : 'csv')
  const token = contentHash({ parser, checksum, options: JSON.parse(JSON.stringify(options)) }).slice(0, 32)
  const prepared = parser === 'csv'
    ? await prepareCsv(ctx.db, bytes, checksum, options as CsvOptions)
    : await prepareSie(ctx.db, bytes, checksum, options as SieOptions)
  return { body, token, prepared }
}

/** POST /api/imports/preview — parse and compare with stored data. Writes nothing. */
export const previewHandler: WriteHandler<ImportPreview> = async (ctx) => {
  const { token, prepared } = await prepare(ctx, ['fileName', 'content', 'parser', 'csv', 'sie'] satisfies (keyof ImportRequest)[])
  return { token, ...prepared.preview }
}

/** POST /api/imports — commit an approved preview. Committing the same file again inserts nothing. */
export const commitHandler: WriteHandler<ImportResult> = async (ctx) => {
  const { body, token, prepared } = await prepare(ctx, ['fileName', 'content', 'parser', 'csv', 'sie', 'token'] satisfies (keyof ImportCommitRequest)[])
  if (v.text(body, 'token', { max: 64 }) !== token) throw new WriteError(409, 'changed', 'The file or options changed since the preview', 'token')
  const result = await commitImport(ctx.db, await prepared.build())
  await audit(ctx, result.reused ? 'import.recommitted' : 'import.committed', result.importId)
  return { importId: result.importId, inserted: result.inserted, updated: result.updated, duplicates: result.duplicates }
}
