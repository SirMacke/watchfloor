/**
 * Named-format imports (Avanza, Montrose, SaveLend, Kameo, FundingPartner, Wise, PayPal, Revolut, eToro): detect → map each source account onto a
 * Watchfloor account → preview → approve → idempotent commit. Same stateless contract as the CSV and SIE4
 * imports: preview and commit both re-run the parser, and the commit must carry the preview's token.
 *
 * - **Mapping memory:** rows keep the source account ref in `source_scope` (`named:<format>:<ref>`), so the
 *   mapping a re-import offers is derived from what earlier imports stored.
 * - **Transfers:** legs the parser paired inside the files, and legs that match an unlinked movement already
 *   stored in another account (opposite amount, same currency, within four days), get one `transfer_group`
 *   once approved; both legs become `transfer` flows.
 * - **Own names:** Wise, PayPal and Revolut recognise a transfer to or from the owner by name. The names are the request's
 *   `ownNames` (part of the approved options, so archived with them) or, without it, the person entities' names.
 * - **Reconstruction (plan §6 rule 2):** for an account with movements and a same-scope anchor balance,
 *   month-end values are walked from the anchor and stored as `reconstructed`. A month that already has a
 *   manual, statement, API or imported value for that scope is left alone.
 * - **Holdings (Avanza, Montrose):** positions per instrument rebuilt from the trades, at month ends and on the file's
 *   last day, are stored as `reconstructed` position rows, with the last trade price per instrument and month as
 *   prices, whatever the month-end cash toggle says (`holdings: false` turns them off). On an account valued as one total they are shown
 *   on the account page and not counted; the total stays the valued figure.
 */
import { createHash } from 'node:crypto'
import {
  accountModeAt, accountPockets, accountsById, ensureInstrument, ensurePocket, existingFingerprints, findImportFile, importedScopes, importedSourceAccounts,
  insertLoanBookStatements, insertPrices, linkTransferLegs, loanBookKeys, movementIdBySource, movementsByFingerprint, movementsForAccounts, observationsForAccounts, openAccountsWithInstitution,
  personNames, unlinkedMovements,
  type Database, type ImportCommit,
} from '@watchfloor/db'
import {
  NAMED_FORMAT_INFO, NAMED_FORMATS, XLSX_LIMITS, detectNamedFile, reconstructMonthEndBalances, runNamedImport, sourceKeyOf,
  type DerivedObservationCandidate, type HoldingInstrument, type NamedFile, type NamedFormat, type NamedMovementCandidate, type NamedRun,
  type ObservationCandidate, type TradePrice,
} from '@watchfloor/importers'
import { classifyImported, contentHash } from '@watchfloor/domain'
import type {
  ImportFormatInfo, NamedImportPreview, NamedInspectResponse, NamedOptions, NamedReconstruction, NamedTransferLink,
} from '../../shared/types/imports'
import type { FlowType } from '../../shared/types/write'
import { localDate, type WriteContext } from './context'
import { notFound, WriteError } from './errors'
import { archivedFiles, sha256 } from './imports-archive'
import { parseError, uploadedFiles } from './imports-files'
import * as v from './validate'

export const NAMED_FILE_LIMIT = XLSX_LIMITS.bytes
const MAX_FILES = 20
const TRANSIT_DAYS = 4
const scopeOf = (format: string, ref: string) => `named:${format}:${ref}`
const reconstructedScope = (format: string) => `reconstructed:${format}`
const holdingsScope = (format: string) => `holdings:${format}`
/** Formats that move securities or loan principal through the cash rows: an unknown row type is a reallocation. */
const HOLDING_FORMATS = new Set<string>([
  'avanza-transactions', 'montrose-transactions', 'savelend-transactions', 'kameo-transactions', 'fundingpartner-transactions', 'etoro-statement',
])
/** Formats that state an account total per currency (one source per currency of the platform). */
const CURRENCY_TOTALS = new Set<string>(['kameo-transactions', 'fundingpartner-transactions'])
/** eToro's movements change realised equity, and its own summary anchors are total equity: never walked. */
const NO_RECONSTRUCTION = new Set<string>(['etoro-statement'])
const PRECEDENCE = ['manual_override', 'statement', 'api', 'psd2', 'import', 'derived'] as const

/** The named formats the wizard recognises, from the importer registry, for the wizard's own text. */
export const importFormats = (): ImportFormatInfo[] =>
  NAMED_FORMATS.map(id => ({ id, label: NAMED_FORMAT_INFO[id].label, institution: NAMED_FORMAT_INFO[id].institution }))

/**
 * Display name of a stored parser id: the institution of a named format, "CSV" or "SIE4", and for an id this
 * build does not know (an importer since removed, the demo seed) the id in words: `demo-p2p-statement` → "Demo p2p statement".
 */
export function importLabel(parser: string): string {
  if (parser === 'generic-csv') return 'CSV'
  if (parser === 'sie4') return 'SIE4'
  const family = parser.split('/')[0] as NamedFormat
  if (Object.hasOwn(NAMED_FORMAT_INFO, family)) return NAMED_FORMAT_INFO[family].institution
  const words = parser.replace(/[-_/]+/g, ' ').trim()
  return words ? words[0]!.toUpperCase() + words.slice(1) : 'Import'
}

const fileChecksum = (files: { bytes: Uint8Array }[]) => files.length === 1
  ? sha256(files[0]!.bytes)
  : createHash('sha256').update('watchfloor-bundle-1\n' + files.map(f => sha256(f.bytes)).sort().join('\n')).digest('hex')

function addDays(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000
const isMovement = (c: { kind: string }): c is NamedMovementCandidate => c.kind === 'movement'
const isObservation = (c: { kind: string }): c is ObservationCandidate => c.kind === 'observation'
const TRANSFER_LIKE = new Set(['deposit', 'withdrawal', 'transfer'])

export function dbFlowType(format: string, m: Pick<NamedMovementCandidate, 'flowType' | 'amount'>): FlowType {
  const outflow = Number(m.amount) < 0
  switch (m.flowType) {
    case 'deposit': case 'withdrawal': case 'transfer': return 'transfer'
    case 'buy': case 'sell': case 'fx': return 'investment_reallocation'
    case 'dividend': case 'interest': case 'fee': case 'tax': case 'refund': return m.flowType
    case 'payment': return outflow ? 'spending' : 'income'
    default: return HOLDING_FORMATS.has(format) ? 'investment_reallocation' : outflow ? 'spending' : 'income'
  }
}

/** The owner's names for own-account transfers (Wise, PayPal, Revolut): the request's list, else the person entities' names. */
const ownNamesFor = async (db: Database, given: string[] | undefined) => given ?? await personNames(db)

/** An optional list of own names: trimmed, without repeats (case-insensitive), in the order given. */
function ownNamesOf(body: Record<string, unknown>): string[] | undefined {
  if (body.ownNames === undefined || body.ownNames === null) return undefined
  const names = v.list(body, 'ownNames', { max: 20 }).map((_, i, all) => v.text(all as never, String(i), { max: 120 }))
  return names.filter((name, i) => names.findIndex(n => n.toLowerCase() === name.toLowerCase()) === i)
}

async function runFiles(db: Database, format: NamedFormat, files: NamedFile[], ownNames?: string[], asOf?: string): Promise<NamedRun> {
  try {
    return await runNamedImport(format, files, { ownNames: await ownNamesFor(db, ownNames), ...(asOf ? { asOf } : {}) })
  } catch (error) {
    return parseError(error)
  }
}

/** Mapping that earlier imports of this format stored, keyed like `NamedSource.key`. */
export async function rememberedMapping(db: Database, format: NamedFormat) {
  const prefix = `named:${format}:`
  const rows = await importedSourceAccounts(db, prefix)
  const mapping = new Map<string, string>()
  for (const r of rows) {
    const ref = r.sourceScope.slice(prefix.length)
    mapping.set(sourceKeyOf(format, { kind: 'movement', accountRef: ref, currency: r.unit } as NamedMovementCandidate), r.accountId)
  }
  return mapping
}

// ─── Inspect ─────────────────────────────────────────────────────────────────

/** POST /api/imports/named/inspect — detect the format and list the source accounts. Writes nothing. */
export async function namedInspectHandler(ctx: WriteContext): Promise<NamedInspectResponse> {
  const body = v.object(ctx.body, ['files', 'ownNames'])
  const files = uploadedFiles(body, NAMED_FILE_LIMIT, MAX_FILES)
  const ownNames = ownNamesOf(body)
  const detected = await Promise.all(files.map(f => detectNamedFile(f).catch(parseError)))
  const formats = [...new Set(detected.map(d => d.format))]
  const listed = files.map(f => ({ fileName: f.fileName, checksum: sha256(f.bytes) }))
  if (formats.length === 1 && formats[0] === null) {
    return { format: null, label: null, institution: null, files: listed, sources: [], rows: 0, warnings: 0 }
  }
  if (formats.length > 1) throw new WriteError(422, 'mixed_formats', 'The files are in different formats; import them one format at a time', 'files')
  const format = formats[0] as NamedFormat
  const info = NAMED_FORMAT_INFO[format]
  if (files.length > 1 && !info.multiFile) throw new WriteError(422, 'one_file', `${info.label} takes one file at a time`, 'files')
  const run = await runFiles(ctx.db, format, files, ownNames)
  const remembered = await rememberedMapping(ctx.db, format)
  const atInstitution = (await openAccountsWithInstitution(ctx.db))
    .filter(a => a.institution.trim().toLowerCase() === info.institution.toLowerCase())
  return {
    format, label: info.label, institution: info.institution, files: listed, rows: run.result.summary.rows, warnings: run.result.warnings.length,
    ...(info.ownNames ? { ownNames: await ownNamesFor(ctx.db, ownNames) } : {}),
    sources: run.sources.map(s => ({
      key: s.key, label: s.label, currencies: s.currencies, rows: s.rows, from: s.from, to: s.to,
      ...(s.accountType ? { accountType: s.accountType } : {}),
      rememberedAccountId: remembered.get(s.key) ?? null,
      suggestedAccountId: remembered.get(s.key) ?? (atInstitution.length === 1 ? atInstitution[0]!.id : null),
    })),
  }
}

// ─── Preview and commit ──────────────────────────────────────────────────────

export function namedOptions(raw: unknown): NamedOptions {
  const o = v.object(raw, ['format', 'mapping', 'linkTransfers', 'reconstruct', 'anchors', 'ownNames', 'holdings'], 'named')
  const ownNames = ownNamesOf(o)
  const format = v.oneOf(o, 'format', NAMED_FORMATS)
  const rawMapping = v.object(o.mapping ?? {}, Object.keys((o.mapping as object | undefined) ?? {}), 'mapping')
  if (Object.keys(rawMapping).length > 200) throw new WriteError(400, 'invalid', 'Too many sources', 'mapping')
  const mapping: Record<string, string | null> = {}
  for (const key of Object.keys(rawMapping).sort()) {
    if (key.length > 120) throw new WriteError(400, 'invalid', 'Source key too long', 'mapping')
    mapping[key] = rawMapping[key] === null || rawMapping[key] === '' ? null : v.id(rawMapping, key)
  }
  const anchors = v.list(o, 'anchors', { max: 100 }).map((a, i) => {
    const anchor = v.object(a, ['key', 'date', 'amount'], `anchors.${i}`)
    return { key: v.text(anchor, 'key', { max: 120 }), date: v.date(anchor, 'date'), amount: v.decimal(anchor, 'amount') }
  }).sort((a, b) => a.key.localeCompare(b.key) || a.date.localeCompare(b.date))
  // Left out when not given (holdings: when on), so requests without them keep their preview token (and use the person names).
  return { format, mapping, linkTransfers: v.bool(o, 'linkTransfers', true), reconstruct: v.bool(o, 'reconstruct', true), anchors,
    ...(ownNames ? { ownNames } : {}), ...(v.bool(o, 'holdings', true) ? {} : { holdings: false }) }
}

type Movements = NonNullable<ImportCommit['movements']>
/** Whole months a statement lists completely, for the cash-flow coverage of the mapped account. */
interface Coverage { accountId: string, from: string, to: string, evidence: string }
type Observations = NonNullable<ImportCommit['observations']>
type Prices = Parameters<typeof insertPrices>[1]
type LoanBookRows = { accountId: string, effectiveDate: string, currency: string, cash: string, principal: string }[]
interface PendingLink { group: string, legs: ({ stored: string } | { accountId: string, sourceScope: string, fingerprint: string })[] }

export interface PreparedNamed {
  token: string
  checksum: string
  files: NamedFile[]
  preview: Omit<NamedImportPreview, 'token'>
  build: () => Promise<{ commit: ImportCommit, reconstructed: Observations, positions: Observations, prices: Prices, loanBook: LoanBookRows, links: PendingLink[], coverage: Coverage[] }>
}

/**
 * The run's complete months mapped onto Watchfloor accounts. Coverage is per source account ref; a per-currency
 * format (Wise, PayPal, Revolut) has one source per currency of the ref, and each account they map to gets it.
 */
export function namedCoverage(run: NamedRun, options: Pick<NamedOptions, 'mapping'>, evidence: string): Coverage[] {
  const out: Coverage[] = []
  for (const c of run.coverage ?? []) {
    const accounts = new Set(run.sources.filter(s => s.ref === c.accountRef).map(s => options.mapping[s.key]).filter((id): id is string => !!id))
    for (const accountId of [...accounts].sort()) out.push({ accountId, from: c.from, to: c.to, evidence })
  }
  return out
}

/**
 * Coverage of named-format files under a stored mapping, for accounts that still exist, with their names. With
 * `importId`, the accounts the import's rows were stored in count too: a file committed again with another
 * mapping keeps the mapping of its first commit in the archive. `asOf` is the day the files were first imported: a
 * period the export states is not taken to reach it (D-0031).
 */
export async function coverageOfFiles(db: Database, files: NamedFile[], options: NamedOptions, importId?: string, asOf?: string) {
  const run = await runFiles(db, options.format, files, options.ownNames, asOf)
  const coverage = namedCoverage(run, options, NAMED_FORMAT_INFO[options.format].label)
  if (importId) {
    const scopes = await importedScopes(db, importId)
    for (const c of run.coverage ?? []) {
      for (const s of scopes) {
        if (s.sourceScope !== scopeOf(options.format, c.accountRef) || coverage.some(x => x.accountId === s.accountId && x.from === c.from)) continue
        coverage.push({ accountId: s.accountId, from: c.from, to: c.to, evidence: NAMED_FORMAT_INFO[options.format].label })
      }
    }
  }
  const names = new Map((await accountsById(db, [...new Set(coverage.map(c => c.accountId))])).map(a => [a.id, a.name]))
  return coverage.filter(c => names.has(c.accountId)).map(c => ({ ...c, account: names.get(c.accountId)! }))
}

export async function prepareNamed(ctx: WriteContext, files: NamedFile[], options: NamedOptions): Promise<PreparedNamed> {
  const db = ctx.db
  const { format } = options
  const info = NAMED_FORMAT_INFO[format]
  const checksum = fileChecksum(files)
  const token = contentHash({ parser: 'named', checksum, options: JSON.parse(JSON.stringify(options)) }).slice(0, 32)
  const run = await runFiles(db, format, files, options.ownNames, localDate(ctx.now()))
  const sourceKeys = new Set(run.sources.map(s => s.key))
  for (const key of Object.keys(options.mapping)) {
    if (!sourceKeys.has(key)) throw new WriteError(400, 'unknown_source', 'The mapping names a source that is not in the files', 'mapping')
  }
  const accountIds = [...new Set(Object.values(options.mapping).filter((id): id is string => !!id))]
  if (!accountIds.length) throw new WriteError(400, 'required', 'Map at least one source to an account', 'mapping')
  const accounts = new Map((await accountsById(db, accountIds)).map(a => [a.id, a]))
  for (const id of accountIds) if (!accounts.has(id)) throw notFound('Account', 'mapping')
  const name = (id: string) => accounts.get(id)?.name ?? id
  const pockets = new Map(await Promise.all(accountIds.map(async id => [id, await accountPockets(db, id)] as const)))
  const today = localDate(ctx.now())

  const target = (c: { accountRef: string } & ({ kind: 'movement', currency: string } | { kind: 'observation', unit: string })) =>
    options.mapping[sourceKeyOf(format, c as NamedMovementCandidate)] ?? null
  const movements = run.result.candidates.filter(isMovement).map(m => ({ m, accountId: target(m), scope: scopeOf(format, m.accountRef) }))
  const observations = run.result.candidates.filter(isObservation).map(o => ({ o, accountId: target(o), scope: scopeOf(format, o.accountRef) }))
  const mappedMoves = movements.filter((x): x is typeof x & { accountId: string } => !!x.accountId)
  const mappedObs = observations.filter((x): x is typeof x & { accountId: string } => !!x.accountId)

  // Duplicates: stored rows with the same source identity.
  const known = new Set<string>()
  const groups = new Map<string, { accountId: string, scope: string, moves: string[], obs: string[] }>()
  for (const x of mappedMoves) {
    const g = groups.get(x.accountId + '|' + x.scope) ?? { accountId: x.accountId, scope: x.scope, moves: [], obs: [] }
    g.moves.push(x.m.fingerprint)
    groups.set(x.accountId + '|' + x.scope, g)
  }
  for (const x of mappedObs) {
    const g = groups.get(x.accountId + '|' + x.scope) ?? { accountId: x.accountId, scope: x.scope, moves: [], obs: [] }
    g.obs.push(x.o.sourceFingerprint)
    groups.set(x.accountId + '|' + x.scope, g)
  }
  for (const g of groups.values()) {
    const [m, o] = await Promise.all([
      existingFingerprints(db, 'movement', g.accountId, 'import', g.scope, g.moves),
      existingFingerprints(db, 'observation', g.accountId, 'import', g.scope, g.obs),
    ])
    m.forEach(fp => known.add(`m|${g.accountId}|${g.scope}|${fp}`))
    o.forEach(fp => known.add(`o|${g.accountId}|${g.scope}|${fp}`))
  }
  const isKnownMove = (x: { accountId: string, scope: string, m: NamedMovementCandidate }) => known.has(`m|${x.accountId}|${x.scope}|${x.m.fingerprint}`)
  const isKnownObs = (x: { accountId: string, scope: string, o: ObservationCandidate }) => known.has(`o|${x.accountId}|${x.scope}|${x.o.sourceFingerprint}`)

  // ── Transfers ──
  const stored = await movementsByFingerprint(db, accountIds, mappedMoves.map(x => x.m.fingerprint))
  const storedLeg = (x: { accountId: string, scope: string, m: NamedMovementCandidate }) =>
    stored.find(s => s.accountId === x.accountId && s.sourceScope === x.scope && s.sourceFingerprint === x.m.fingerprint)
  const legRef = (x: { accountId: string, scope: string, m: NamedMovementCandidate }) => {
    const s = storedLeg(x)
    return s ? { stored: s.id } : { accountId: x.accountId, sourceScope: x.scope, fingerprint: x.m.fingerprint }
  }
  const links: PendingLink[] = []
  const previewLinks: NamedTransferLink[] = []
  const linked = new Set<typeof mappedMoves[number]>()
  const eligible = (x: typeof mappedMoves[number]) => TRANSFER_LIKE.has(x.m.flowType) && !storedLeg(x)?.transferGroup
  // 1. Legs the parser paired, when both are mapped to different accounts.
  const byHint = new Map<string, typeof mappedMoves>()
  for (const x of mappedMoves) {
    if (!x.m.transferGroupHint || !eligible(x)) continue
    byHint.set(x.m.transferGroupHint, [...(byHint.get(x.m.transferGroupHint) ?? []), x])
  }
  for (const [hint, legs] of byHint) {
    if (legs.length !== 2 || legs[0]!.accountId === legs[1]!.accountId) continue
    const [a, b] = legs as [typeof legs[number], typeof legs[number]]
    links.push({ group: `tg:${hint}`, legs: [legRef(a), legRef(b)] })
    linked.add(a).add(b)
    previewLinks.push({ date: a.m.date, account: name(a.accountId), amount: a.m.amount, currency: a.m.currency, text: a.m.description || a.m.sourceType,
      other: { account: name(b.accountId), date: b.m.date, text: b.m.description || b.m.sourceType, stored: false } })
  }
  // 2. Other unlinked legs: match against stored movements in other accounts, then against each other.
  const open = mappedMoves.filter(x => eligible(x) && !linked.has(x))
  const taken = new Set<string>()
  const ownStored = new Set(stored.map(s => s.id))
  for (const currency of [...new Set(open.map(x => x.m.currency))]) {
    const legs = open.filter(x => x.m.currency === currency)
    const dates = legs.map(x => x.m.date).sort()
    const candidates = (await unlinkedMovements(db, currency, addDays(dates[0]!, -TRANSIT_DAYS), addDays(dates.at(-1)!, TRANSIT_DAYS)))
      .filter(c => !ownStored.has(c.id))
    for (const x of legs) {
      if (linked.has(x)) continue
      const want = -Number(x.m.amount)
      const best = candidates.filter(c => !taken.has(c.id) && c.accountId !== x.accountId && Math.abs(Number(c.amount) - want) < 1e-9
        && dayDiff(c.effectiveDate, x.m.date) <= TRANSIT_DAYS)
        .sort((p, q) => dayDiff(p.effectiveDate, x.m.date) - dayDiff(q.effectiveDate, x.m.date) || p.id.localeCompare(q.id))[0]
      const peer = best ? undefined : legs.find(y => y !== x && !linked.has(y) && y.accountId !== x.accountId
        && Math.abs(Number(y.m.amount) + Number(x.m.amount)) < 1e-9 && dayDiff(y.m.date, x.m.date) <= TRANSIT_DAYS)
      if (!best && !peer) continue
      const group = 'xfer:' + createHash('sha256').update([x.accountId + '|' + x.m.fingerprint, best ? best.id : peer!.accountId + '|' + peer!.m.fingerprint]
        .sort().join('\n')).digest('hex').slice(0, 24)
      if (best) {
        taken.add(best.id)
        links.push({ group, legs: [legRef(x), { stored: best.id }] })
      } else {
        linked.add(peer!)
        links.push({ group, legs: [legRef(x), legRef(peer!)] })
      }
      linked.add(x)
      previewLinks.push({ date: x.m.date, account: name(x.accountId), amount: x.m.amount, currency, text: x.m.description || x.m.sourceType,
        other: best
          ? { account: name(best.accountId), date: best.effectiveDate, text: best.description, stored: true }
          : { account: name(peer!.accountId), date: peer!.m.date, text: peer!.m.description || peer!.m.sourceType, stored: false } })
    }
  }
  // Stored counterparts may sit in accounts this import does not map: name them too.
  const others = [...new Set(previewLinks.map(l => l.other.account).filter(id => !accounts.has(id)))]
  if (others.length) {
    const names = new Map((await accountsById(db, others)).map(a => [a.id, a.name]))
    for (const l of previewLinks) l.other.account = names.get(l.other.account) ?? l.other.account
  }

  // ── Observations: account total or pocket, as the CSV import decides ──
  const notes: string[] = []
  // Kameo and FundingPartner state one total per currency. Sent to one account, each is that currency's part of
  // it: a pocket, counted at its own rate each month, when the account is valued by components. An account valued
  // as one total has room for one of them only, so the others would drop out of its value: say so.
  const totalUnits = new Map<string, Set<string>>()
  if (CURRENCY_TOTALS.has(format)) {
    for (const x of mappedObs) if (x.o.scope === 'account_total') totalUnits.set(x.accountId, (totalUnits.get(x.accountId) ?? new Set()).add(x.o.unit))
  }
  const obsTargets = await Promise.all(mappedObs.map(async x => {
    const mode = await accountModeAt(db, x.accountId, x.o.effectiveDate) ?? 'total'
    const p = pockets.get(x.accountId) ?? []
    const units = totalUnits.get(x.accountId)
    if (units && x.o.scope === 'account_total' && mode === 'components') return { ...x, scope_: 'pocket' as const }
    if (units && units.size > 1 && mode === 'total') {
      notes.push(`${name(x.accountId)} is valued as one total and gets ${[...units].sort().join(' and ')} from this file: only the latest of them would count. `
        + 'Set its value entry to Per holding from its opening date (one part per currency), or map each currency to its own account')
    }
    const total = x.o.scope === 'account_total' || (mode === 'total' && p.length <= 1 && (!p[0] || p[0].currency === x.o.unit))
    if (x.o.scope === 'account_total' && mode === 'components') notes.push(`${name(x.accountId)} is valued by components; its total from the file is stored but not counted`)
    if (!total && mode === 'total') notes.push(`${name(x.accountId)} is valued as one total; its ${x.o.unit} balances are stored as pocket values and not counted`)
    return { ...x, scope_: total ? 'account_total' as const : 'pocket' as const }
  }))

  // ── Reconstruction ──
  const reconstruction: NamedReconstruction[] = []
  const reconstructedRows: { accountId: string, currency: string, scope: 'account_total' | 'pocket', month: string, amount: string, fingerprint: string, anchor: { date: string, source: string } }[] = []
  if (options.reconstruct && !NO_RECONSTRUCTION.has(format)) {
    const [storedObs, storedMoves] = await Promise.all([observationsForAccounts(db, accountIds), movementsForAccounts(db, accountIds)])
    for (const accountId of accountIds) {
      const account = accounts.get(accountId)!
      for (const currency of [...new Set(mappedMoves.filter(x => x.accountId === accountId).map(x => x.m.currency))].sort()) {
        const key = `${accountId}|${currency}`
        const fresh = mappedMoves.filter(x => x.accountId === accountId && x.m.currency === currency)
        const lastDate = fresh.map(x => x.m.date).sort().at(-1)!
        const mode = await accountModeAt(db, accountId, lastDate) ?? 'total'
        const p = pockets.get(accountId) ?? []
        const scope: 'account_total' | 'pocket' = mode === 'total' ? 'account_total' : 'pocket'
        const entry: NamedReconstruction = { key, accountId, account: account.name, currency, scope, anchor: null, months: [], kept: [] }
        reconstruction.push(entry)
        if (mode === 'total' && ((p[0] && p[0].currency !== currency) || p.length > 1)) { entry.reason = 'The account is one total in another currency'; continue }
        if (mode === 'total' && !['cash', 'p2p'].includes(account.reportingClass)) { entry.reason = 'Holdings are valued at market; only the cash pocket can be rebuilt (value the account by components)'; continue }
        // P2P totals are cash plus principal at cost, so lending and repayments do not change them.
        const counts = (flow: string) => !((mode === 'total' || CURRENCY_TOTALS.has(format)) && account.reportingClass === 'p2p' && flow === 'investment_reallocation')
        const walk = new Map<string, { date: string, amount: string }>()
        for (const m of storedMoves) {
          if (m.accountId === accountId && m.unit === currency && counts(m.flowType)) walk.set(`${m.sourceScope}|${m.sourceFingerprint}`, { date: m.effectiveDate, amount: m.amount })
        }
        for (const x of fresh) {
          if (counts(dbFlowType(format, x.m))) walk.set(`${x.scope}|${x.m.fingerprint}`, { date: x.m.date, amount: x.m.amount })
        }
        const legs = [...walk.values()]
        const firstDate = legs.map(l => l.date).sort()[0]!
        const sameScope = (o: typeof storedObs[number]) => o.accountId === accountId && o.unit === currency
          && (scope === 'account_total' ? o.scope === 'account_total' : o.scope === 'pocket' && o.currency === currency)
        const entered = options.anchors?.filter(a => a.key === key).at(-1)
        const anchors = storedObs.filter(o => sameScope(o) && o.sourceKind !== 'reconstructed' && o.effectiveDate >= addDays(firstDate, -1)
          && (o.status === 'value' ? o.amount !== null : o.status === 'explicit_zero'))
          .sort((a, b) => PRECEDENCE.indexOf(a.sourceKind as typeof PRECEDENCE[number]) - PRECEDENCE.indexOf(b.sourceKind as typeof PRECEDENCE[number])
            || b.effectiveDate.localeCompare(a.effectiveDate) || String(b.recordedAt).localeCompare(String(a.recordedAt)))
        const anchor = entered ? { date: entered.date, amount: entered.amount, source: 'entered' }
          : anchors[0] ? { date: anchors[0].effectiveDate, amount: anchors[0].status === 'value' ? anchors[0].amount! : '0', source: anchors[0].sourceKind } : null
        if (!anchor) { entry.reason = 'No balance to start from: enter one, or add a statement value first'; continue }
        entry.anchor = { date: anchor.date, amount: anchor.amount, source: anchor.source }
        const to = [lastDate, anchor.date].sort().at(-1)! > today ? today : [lastDate, anchor.date].sort().at(-1)!
        const rebuilt = reconstructMonthEndBalances(legs.map(l => ({ kind: 'movement', accountRef: accountId, currency, date: l.date, amount: l.amount,
          description: '', fingerprint: '', flowType: 'other', sourceType: '' }) as NamedMovementCandidate),
        { accountRef: accountId, currency, date: anchor.date, amount: anchor.amount }, { from: firstDate, to })
        // Months with a manual, statement, API or imported value for this scope (stored or in this import) stay as they are.
        const held = new Set([
          ...storedObs.filter(o => o.sourceKind !== 'reconstructed' && o.accountId === accountId
            && (o.scope === 'account_total' || (o.scope === 'pocket' && o.currency === currency))).map(o => o.effectiveDate.slice(0, 7)),
          ...obsTargets.filter(x => x.accountId === accountId && (x.scope_ === 'account_total' || x.o.unit === currency)).map(x => x.o.effectiveDate.slice(0, 7)),
        ])
        const storedRebuilt = new Set(storedObs.filter(o => sameScope(o) && o.sourceKind === 'reconstructed').map(o => `${o.effectiveDate}|${Number(o.amount)}`))
        for (const r of rebuilt) {
          const month = r.effectiveDate.slice(0, 7)
          if (r.effectiveDate < account.openedOn || (account.closedOn && r.effectiveDate > account.closedOn) || r.effectiveDate > today) continue
          if (held.has(month)) { entry.kept.push(month); continue }
          const already = storedRebuilt.has(`${r.effectiveDate}|${Number(r.amount)}`)
          entry.months.push({ month, amount: r.amount!, stored: already })
          reconstructedRows.push({ accountId, currency, scope, month: r.effectiveDate, amount: r.amount!, fingerprint: r.sourceFingerprint, anchor })
        }
        if (!entry.months.length && !entry.reason) entry.reason = entry.kept.length ? 'Every month already has a value' : 'No month-end in range'
      }
    }
  }

  // ── Coverage: a bank statement lists every row of its period, an export every row of its date span (D-0027) ──
  const coverage = namedCoverage(run, options, info.label)
  for (const c of coverage) {
    notes.push(`${name(c.accountId)}: every transaction from ${c.from.slice(0, 7)} to ${c.to.slice(0, 7)} is in the file, so cash flow counts these months as complete`)
  }
  // ── Holdings (Avanza, Montrose): independent of the month-end cash toggle ──
  const positionRows: { accountId: string, position: DerivedObservationCandidate, instrument: HoldingInstrument }[] = []
  const priceRows = new Map<string, { instrument: HoldingInstrument, price: TradePrice }>()
  if (options.holdings !== false) {
    for (const h of run.holdings ?? []) {
      const accountId = options.mapping[sourceKeyOf(format, { kind: 'movement', accountRef: h.accountRef, currency: '' } as NamedMovementCandidate)]
      if (!accountId) continue
      const account = accounts.get(accountId)!
      const instrumentOf = new Map(h.instruments.map(i => [i.key, i]))
      // A month end still to come is not a fact yet; months outside the account's life are left out, as for cash.
      const kept = h.positions.filter(p => p.effectiveDate <= today && p.effectiveDate >= account.openedOn
        && !(account.closedOn && p.effectiveDate > account.closedOn))
      for (const position of kept) positionRows.push({ accountId, position, instrument: instrumentOf.get(position.unit)! })
      for (const price of h.prices) {
        const instrument = instrumentOf.get(price.key)!
        if (price.date <= today) priceRows.set(`${instrument.key}|${instrument.currency}|${price.currency}|${price.date}`, { instrument, price })
      }
      const mode = kept.length ? await accountModeAt(db, accountId, kept.at(-1)!.effectiveDate) ?? 'total' : 'components'
      if (mode === 'total') notes.push(`${name(accountId)} is valued as one total; its holdings are shown on the account page and not counted`)
    }
  }
  const storedPositions = new Set<string>()
  for (const accountId of new Set(positionRows.map(r => r.accountId))) {
    const fingerprints = positionRows.filter(r => r.accountId === accountId).map(r => r.position.sourceFingerprint)
    for (const fp of await existingFingerprints(db, 'observation', accountId, 'reconstructed', holdingsScope(format), fingerprints)) {
      storedPositions.add(`${accountId}|${fp}`)
    }
  }
  const newHoldings = positionRows.filter(r => !storedPositions.has(`${r.accountId}|${r.position.sourceFingerprint}`)).length

  // ── Loan book (P2P): cash and principal at cost at month ends and on the file's last day, for mapped P2P accounts ──
  const loanBook: LoanBookRows = []
  for (const b of run.result.loanBook ?? []) {
    const accountId = options.mapping[sourceKeyOf(format, { kind: 'movement', accountRef: b.accountRef, currency: b.currency } as NamedMovementCandidate)]
    const account = accountId ? accounts.get(accountId) : undefined
    if (!account || account.reportingClass !== 'p2p' || b.date > today || b.date < account.openedOn || (account.closedOn && b.date > account.closedOn)) continue
    loanBook.push({ accountId: account.id, effectiveDate: b.date, currency: b.currency, cash: b.cash, principal: b.principal })
  }
  const storedBook = new Set((await loanBookKeys(db, [...new Set(loanBook.map(r => r.accountId))])).map(k => `${k.accountId}|${k.effectiveDate}|${k.currency}`))
  const newLoanBook = loanBook.filter(r => !storedBook.has(`${r.accountId}|${r.effectiveDate}|${r.currency}`)).length

  // ── Preview ──
  const totals = new Map<string, { inflows: number, outflows: number }>()
  for (const x of mappedMoves) {
    const t = totals.get(x.m.currency) ?? { inflows: 0, outflows: 0 }
    const n = Number(x.m.amount)
    if (n >= 0) t.inflows += n
    else t.outflows -= n
    totals.set(x.m.currency, t)
  }
  const fixed = (n: number) => (Math.round(n * 1e6) / 1e6).toFixed(2)
  const dates = [...mappedMoves.map(x => x.m.date), ...mappedObs.map(x => x.o.effectiveDate)].sort()
  const existing = mappedMoves.filter(isKnownMove).length + mappedObs.filter(isKnownObs).length
  const newRebuilt = reconstruction.flatMap(r => r.months).filter(m => !m.stored).length
  const preview: PreparedNamed['preview'] = {
    parser: 'named', format, label: info.label, checksum, alreadyImported: !!await findImportFile(db, checksum, format),
    rows: run.result.summary.rows, dateRange: dates.length ? { from: dates[0]!, to: dates.at(-1)! } : null,
    totals: [...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, t]) => ({ currency, inflows: fixed(t.inflows), outflows: fixed(t.outflows), net: fixed(t.inflows - t.outflows) })),
    counts: { movements: mappedMoves.length, observations: mappedObs.length, statementLines: 0, contributions: 0 },
    duplicates: { existing, inFile: 0 },
    warnings: run.result.warnings.slice(0, 50),
    sample: mappedMoves.slice(0, 8).map(x => ({ date: x.m.date, text: x.m.description || x.m.sourceType, amount: x.m.amount, currency: x.m.currency, duplicate: isKnownMove(x) })),
    accounts: accountIds.map(id => ({
      accountId: id, account: name(id),
      sources: run.sources.filter(s => options.mapping[s.key] === id).map(s => s.label),
      movements: mappedMoves.filter(x => x.accountId === id).length, observations: mappedObs.filter(x => x.accountId === id).length,
    })),
    skippedSources: run.sources.filter(s => !options.mapping[s.key]).map(s => s.label),
    links: options.linkTransfers ? previewLinks : [],
    reconstruction, reconstructed: newRebuilt, holdings: newHoldings, prices: priceRows.size, loanBook: newLoanBook,
    notes: [...new Set(notes)],
  }

  return {
    token, checksum, files, preview,
    build: async () => {
      const groupOf = new Map<string, string>()
      if (options.linkTransfers) {
        for (const link of links) for (const leg of link.legs) if ('fingerprint' in leg) groupOf.set(`${leg.accountId}|${leg.sourceScope}|${leg.fingerprint}`, link.group)
      }
      const movementRows: Movements = mappedMoves.map(x => {
        const group = groupOf.get(`${x.accountId}|${x.scope}|${x.m.fingerprint}`) ?? null
        const description = (x.m.description || x.m.sourceType || '·').slice(0, 500)
        // Spending rules (category, or tax / own transfer / income); read time applies the same rules again.
        const rules = group ? null : classifyImported({ flowType: dbFlowType(format, x.m), amount: x.m.amount, description, counterparty: x.m.counterparty })
        const flowType = (rules?.flowType ?? 'transfer') as FlowType
        return { accountId: x.accountId, effectiveDate: x.m.date, amount: x.m.amount, unit: x.m.currency, flowType,
          category: (rules?.category ?? null) as Movements[number]['category'], description,
          counterparty: x.m.counterparty ?? null, transferGroup: group, classification: 'import', sourceKind: 'import' as const,
          sourceScope: x.scope, sourceFingerprint: x.m.fingerprint }
      })
      const pocketId = async (accountId: string, currency: string) => (await ensurePocket(db, accountId, currency)).pocket.id
      const observationRows: Observations = []
      for (const x of obsTargets) {
        observationRows.push({ accountId: x.accountId, scope: x.scope_, pocketId: x.scope_ === 'pocket' ? await pocketId(x.accountId, x.o.unit) : null,
          effectiveDate: x.o.effectiveDate, amount: x.o.amount ?? null, quantity: null, unit: x.o.unit, sourceKind: 'import',
          sourceScope: x.scope, sourceFingerprint: x.o.sourceFingerprint, parserVersion: run.parserVersion })
      }
      const reconstructed: Observations = []
      for (const r of reconstructedRows) {
        reconstructed.push({ accountId: r.accountId, scope: r.scope, pocketId: r.scope === 'pocket' ? await pocketId(r.accountId, r.currency) : null,
          effectiveDate: r.month, amount: r.amount, quantity: null, unit: r.currency, sourceKind: 'reconstructed', sourceScope: reconstructedScope(format),
          sourceFingerprint: r.fingerprint, parserVersion: run.parserVersion, confidence: 'estimated',
          reason: `Reconstructed from movements and the ${r.anchor.source.replace('_', ' ')} balance of ${r.anchor.date}` })
      }
      // Instruments by ISIN (else symbol or name) and quote currency; the position unit is that same key.
      const instrumentIds = new Map<string, string>()
      const instrumentId = async (i: HoldingInstrument) => {
        const k = `${i.key}|${i.currency}`
        if (!instrumentIds.has(k)) instrumentIds.set(k, (await ensureInstrument(db, { symbol: i.key, name: i.name, kind: i.kind, quoteUnit: i.currency })).id)
        return instrumentIds.get(k)!
      }
      const positions: Observations = []
      for (const { accountId, position: p, instrument } of positionRows) {
        const zero = Number(p.quantity) === 0
        positions.push({ accountId, scope: 'position', pocketId: null, instrumentId: await instrumentId(instrument), effectiveDate: p.effectiveDate,
          amount: null, quantity: zero ? null : p.quantity!, status: zero ? 'explicit_zero' : 'value', unit: p.unit, sourceKind: 'reconstructed',
          sourceScope: holdingsScope(format), sourceFingerprint: p.sourceFingerprint, parserVersion: run.parserVersion, confidence: 'estimated',
          reason: `Rebuilt from the trades since ${p.anchorDate}` })
      }
      const prices: Prices = []
      for (const { instrument, price } of priceRows.values()) {
        prices.push({ instrumentId: await instrumentId(instrument), effectiveDate: price.date, provider: `trade:${format}`, unit: price.currency, amount: price.price })
      }
      return {
        commit: { checksum, parser: format, parserVersion: run.parserVersion, movements: movementRows, observations: observationRows },
        reconstructed, positions, prices, loanBook,
        links: options.linkTransfers ? links.filter(l => l.legs.some(leg => 'stored' in leg)) : [],
        coverage,
      }
    },
  }
}

/** After the commit: cross-import links (one leg already stored) are applied by id. Idempotent. */
export async function applyLinks(db: Database, links: PendingLink[]) {
  let linkedLegs = 0
  for (const link of links) {
    const ids: string[] = []
    for (const leg of link.legs) {
      if ('stored' in leg) { ids.push(leg.stored); continue }
      const id = await movementIdBySource(db, leg.accountId, leg.sourceScope, leg.fingerprint)
      if (id) ids.push(id)
    }
    if (ids.length === 2) linkedLegs += await linkTransferLegs(db, [{ group: link.group, ids }])
  }
  return linkedLegs
}

/** Validates a named request's files (or archived files) and options. */
export function namedRequest(body: Record<string, unknown>) {
  const options = namedOptions(body.named)
  const files = body.archiveId !== undefined ? null : uploadedFiles(body, NAMED_FILE_LIMIT, MAX_FILES)
  return { options, files }
}

export const namedArchivePayload = (prepared: PreparedNamed, options: NamedOptions, parserVersion: string) => ({
  format: 'watchfloor-archive-1' as const, parser: 'named', parserId: options.format, parserVersion, options, files: archivedFiles(prepared.files),
})
