import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, schema, type Client } from '@watchfloor/db'
import type {
  ArchiveCoverageResponse, ArchiveListResponse, NamedImportPreview, NamedImportResult, NamedInspectResponse, ReparseResponse,
} from '../shared/types/imports'
import { KEEPS_READ_MODEL } from '../server/write/routes'
import type { CreatedResponse, EntryContext, ImportPreview, ImportResult } from '../shared/types/write'
import type { BrokerDetail, P2PDetail } from '../shared/types/dashboard'
import { NAMED_FORMAT_INFO, NAMED_FORMATS } from '@watchfloor/importers'
import { decryptEnvelope, encryptEnvelope, loadKeyRing, parseKeyRing } from '../server/utils/crypto'
import { resetArchiveConfig } from '../server/write/imports-archive'
import { importLabel } from '../server/write/imports-named'
import { accountDetail } from '../server/services/details'
import { buildModel } from '../server/services/model'
import { AVANZA_HOLDINGS, MONTROSE_HOLDINGS } from '../../../packages/importers/test/named/holdings-files'
import { harness } from './harness'

// Synthetic only: the importers' invented fixtures, a master key and an archive folder made per run.
const named = join(import.meta.dirname, '../../../packages/importers/test/named/fixtures')
const generic = join(import.meta.dirname, '../../../packages/importers/test/fixtures')
const upload = (file: string, dir = named, as = file) => ({ fileName: as, content: readFileSync(join(dir, file)).toString('base64') })

let client: Client
const { call, ok } = harness(() => client)
const archive = mkdtempSync(join(tmpdir(), 'wf-archive-'))
const MASTER = randomBytes(32).toString('base64')

beforeAll(async () => {
  process.env.WATCHFLOOR_ARCHIVE_DIR = archive
  process.env.WATCHFLOOR_MASTER_KEY = `t1:${MASTER}`
  resetArchiveConfig()
  client = createClient({ memory: true })
  await client.migrate()
}, 120_000)
afterAll(async () => {
  await client?.close()
  rmSync(archive, { recursive: true, force: true })
  delete process.env.WATCHFLOOR_ARCHIVE_DIR
  delete process.env.WATCHFLOOR_MASTER_KEY
  resetArchiveConfig()
})

let person = ''
async function account(name: string, extra: Record<string, unknown> = {}) {
  person ||= (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
  return (await ok<CreatedResponse>('POST', '/api/accounts', {
    name, type: 'current', holderId: person, institutionName: 'Example', reportingClass: 'cash', liquidityTier: 'immediate',
    freshnessDays: 45, openedOn: '2024-12-01', mode: 'total', currencies: ['SEK'], ...extra,
  })).id
}

/** Inspect → map every source by `assign` → preview → commit → re-preview and re-commit. */
async function importTwice(files: ReturnType<typeof upload>[], assign: (key: string) => string | null, extra: Record<string, unknown> = {}) {
  const inspected = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files })
  const mapping = Object.fromEntries(inspected.sources.map(s => [s.key, assign(s.key)]))
  const request = { files, named: { format: inspected.format, mapping, ...extra } }
  const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
  expect(preview.duplicates.existing).toBe(0)
  const result = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: preview.token })
  expect(result.inserted.movements).toBe(preview.counts.movements)
  expect(result.inserted.observations).toBe(preview.counts.observations)
  expect(result.reconstructed).toBe(preview.reconstructed)
  expect(result.holdings).toBe(preview.holdings)
  expect(result.loanBook).toBe(preview.loanBook)

  const again = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
  expect(again).toMatchObject({ alreadyImported: true, token: preview.token, reconstructed: 0, holdings: 0, loanBook: 0, links: [] })
  expect(again.duplicates.existing).toBe(preview.counts.movements + preview.counts.observations)
  const second = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: again.token })
  expect(second).toMatchObject({ importId: result.importId, inserted: { movements: 0, observations: 0 }, reconstructed: 0, holdings: 0, prices: 0, loanBook: 0, linked: 0 })
  const remembered = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files })
  for (const s of remembered.sources) expect(s.rememberedAccountId).toBe(mapping[s.key] ?? null)
  return { inspected, preview, result }
}

describe('named imports', () => {
  it('Avanza: three accounts, KF → savings transfer linked, re-import is a no-op', async () => {
    const trading = await account('Example ISK', { reportingClass: 'broker', mode: 'components', type: 'isk' })
    const kf = await account('Example KF', { reportingClass: 'broker', mode: 'components', type: 'endowment_insurance' })
    const savings = await account('Example savings')
    const map: Record<string, string> = { 'avanza:1111111': trading, 'avanza:2222222': kf, 'avanza:3333333': savings }
    const { inspected, preview, result } = await importTwice([upload('avanza-transactions.csv')], key => map[key]!)
    expect(inspected).toMatchObject({ format: 'avanza-transactions', institution: 'Avanza' })
    expect(preview.links).toMatchObject([{ account: 'Example KF', amount: '-2000', other: { account: 'Example savings', stored: false } }])
    expect(result.linked).toBe(2)
    const legs = (await client.db.select().from(schema.movement)).filter(m => m.transferGroup?.startsWith('tg:avanza'))
    expect(legs.map(m => [m.accountId, m.flowType]).sort()).toEqual([[kf, 'transfer'], [savings, 'transfer']].sort())
    expect(preview.reconstruction.find(r => r.accountId === savings)?.reason).toMatch(/No balance/)
  })

  it('SaveLend: two portfolios, Wise: three balances, PayPal and an eToro workbook import idempotently', async () => {
    const primary = await account('SaveLend primary', { reportingClass: 'p2p', type: 'p2p_loan_book', liquidityTier: 'months' })
    const second = await account('SaveLend second', { reportingClass: 'p2p', type: 'p2p_loan_book', liquidityTier: 'months' })
    const savelend = await importTwice([upload('savelend-primary.csv'), upload('savelend-andra-depa.csv')],
      key => key === 'savelend:primary' ? primary : second, { reconstruct: false })
    expect(savelend.result.linked).toBe(2)
    const book = (await client.db.select().from(schema.loanBookStatement)).filter(b => b.accountId === primary || b.accountId === second)
    expect(book.map(b => [b.accountId === primary ? 'primary' : 'second', b.effectiveDate, Number(b.cash), Number(b.principal), Number(b.impairment)]).sort())
      .toEqual([['primary', '2025-01-31', 4254.0226, 750, 0], ['primary', '2025-02-28', 3374.2605, 630, 0], ['second', '2025-02-27', 100.75, 900, 0]])

    const wise = await account('Wise', { mode: 'components', type: 'multi_currency', currencies: ['EUR', 'SEK', 'USD'] })
    // Named as in Wise's yearly zip, one file per currency balance: `statement_<balance id>_<currency>_<from>_<to>`.
    const w = await importTwice(['EUR', 'SEK', 'USD'].map((currency, i) => upload(`wise-${currency}.csv`, named, `statement_1234567${i}_${currency}_2025-01-01_2025-12-31.csv`)), () => wise)
    expect(w.inspected.sources.map(s => s.key)).toEqual(['wise|EUR', 'wise|SEK'])
    // The rows end in February; the files state the whole of 2025, and that is what counts (D-0031).
    expect((await client.db.select().from(schema.coverageInterval)).filter(c => c.accountId === wise).map(c => [c.from, c.to])).toEqual([['2025-01-01', '2025-12-31']])
    const pockets = (await client.db.select().from(schema.observation)).filter(o => o.accountId === wise)
    expect(pockets.length).toBe(w.preview.counts.observations)
    expect(pockets.every(o => o.scope === 'pocket' && o.sourceScope === 'named:wise-statement:wise')).toBe(true)

    const paypal = await account('PayPal', { mode: 'components', currencies: ['SEK', 'USD', 'EUR'] })
    const p = await importTwice([upload('paypal-activity.csv')], () => paypal)
    expect(p.preview.counts.movements).toBeGreaterThan(4)

    const etoro = await account('eToro', { reportingClass: 'broker', type: 'brokerage', currencies: ['USD'], liquidityTier: 'days' })
    const e = await importTwice([upload('etoro-account-statement.xlsx')], () => etoro)
    expect(e.inspected.format).toBe('etoro-statement')
    const totals = (await client.db.select().from(schema.observation)).filter(o => o.accountId === etoro)
    expect(totals.map(o => [o.scope, o.effectiveDate, Number(o.amount)]).sort()).toEqual([['account_total', '2024-12-31', 0], ['account_total', '2025-02-28', 430.55]])
    // Deposits and payouts: no trades, fees or copy rows, and the USD amounts in SEK.
    await client.db.insert(schema.fxRate).values({ base: 'USD', quote: 'SEK', effectiveDate: '2024-12-31', provider: 'riksbank', rate: '10', recordedAt: '2025-01-01T00:00:00Z' })
    const detail = accountDetail(await buildModel(client, new Date('2026-02-10T12:00:00Z')), etoro) as BrokerDetail
    expect(detail.flows.map(f => [f.type, f.amount])).toEqual([['Withdrawal', '-1000'], ['Dividend', '12'], ['Deposit', '5000']])
  }, 60_000)

  it('Montrose, Kameo, FundingPartner and Revolut import idempotently with their transfers linked', async () => {
    const isk = await account('Montrose ISK', { reportingClass: 'broker', mode: 'components', type: 'isk' })
    const depa = await account('Montrose depå', { reportingClass: 'broker', mode: 'components', type: 'brokerage' })
    const m = await importTwice([upload('montrose-transactions.csv')], key => key === 'montrose:9000001' ? isk : depa)
    expect(m.inspected).toMatchObject({ format: 'montrose-transactions', institution: 'Montrose' })
    expect(m.inspected.sources.map(s => [s.key, s.label])).toEqual([['montrose:9000001', 'Account 9000001'], ['montrose:9000002', 'Account 9000002']])
    expect(m.result.linked).toBe(2)
    const moves = (await client.db.select().from(schema.movement)).filter(x => x.accountId === isk)
    expect(moves.filter(x => x.flowType === 'investment_reallocation').length).toBeGreaterThan(3)

    const p2p = { reportingClass: 'p2p', type: 'p2p_loan_book', liquidityTier: 'months', openedOn: '2025-01-01' }
    const kameoSek = await account('Kameo SEK', p2p)
    const kameoNok = await account('Kameo NOK', { ...p2p, currencies: ['NOK'] })
    const k = await importTwice([upload('kameo-transactions.csv')], key => key === 'kameo:SEK' ? kameoSek : kameoNok)
    expect(k.inspected.sources.map(s => s.key)).toEqual(['kameo:NOK', 'kameo:SEK'])
    expect(k.result.linked).toBe(2)
    const kameoTotals = (await client.db.select().from(schema.observation)).filter(o => o.accountId === kameoSek && o.sourceKind === 'import')
    expect(kameoTotals.every(o => o.scope === 'account_total')).toBe(true)
    expect(kameoTotals.map(o => [o.effectiveDate, Number(o.amount)]).sort().at(-1)).toEqual(['2025-02-25', 7045])
    const kameoBook = (await client.db.select().from(schema.loanBookStatement)).filter(b => b.accountId === kameoSek)
    expect(kameoBook.map(b => [b.effectiveDate, b.currency, Number(b.cash), Number(b.principal)]).sort()).toEqual([['2025-01-31', 'SEK', 6000, 4000], ['2025-02-25', 'SEK', 3545, 3500]])

    // One account for both currencies: the page takes each currency's newest statement (SEK ends 25 Feb, NOK too here)
    // and gives each currency its own column, in its own currency; only the total is in kronor.
    const kameoBoth = await account('Kameo both', { ...p2p, currencies: ['SEK', 'NOK'] })
    const bothRequest = { files: [upload('kameo-transactions.csv')], named: { format: 'kameo-transactions', mapping: { 'kameo:SEK': kameoBoth, 'kameo:NOK': kameoBoth } } }
    const bothPreview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', bothRequest)
    // Valued as one total, the account has room for one currency's total: the preview says so.
    expect(bothPreview.notes.filter(n => n.startsWith('Kameo both is valued as one total and gets NOK and SEK'))).toHaveLength(1)
    expect((await ok<NamedImportResult>('POST', '/api/imports/named', { ...bothRequest, token: bothPreview.token })).loanBook).toBe(3)
    await client.db.insert(schema.fxRate).values({ base: 'NOK', quote: 'SEK', effectiveDate: '2024-12-31', provider: 'riksbank', rate: '0.5', recordedAt: '2025-01-01T00:00:00Z' })
    // Rows are recorded at the database's clock, so the model is built after it.
    const after = () => buildModel(client, new Date(Date.now() + 60_000))
    const both = accountDetail(await after(), kameoBoth) as P2PDetail
    // The export states cash and principal. It says nothing of what is late or impaired: no row or status of zeros (D-0037).
    expect(both.book).toMatchObject({ base: 'SEK', currencies: ['SEK', 'NOK'], fx: [{ pair: 'NOK/SEK', rate: '0.5' }] })
    expect(both.book!.balances.map(b => [b.label, ...b.amounts, b.total])).toEqual([
      ['Uninvested cash', '3545', '980', '4035'], ['Principal', '3500', '0', '3500'], ['Book value', '7045', '980', '7535'],
    ])
    expect([both.book!.states, both.book!.maturity, both.book!.overdue, both.recovery]).toEqual([[], [], null, null])
    // An account for NOK alone has a NOK column and the total in kronor; one for kronor alone is one column.
    const alone = await after()
    expect((accountDetail(alone, kameoNok) as P2PDetail).book).toMatchObject({ currencies: ['NOK'], balances: [{ amounts: ['980'], total: '490' }, { amounts: ['0'], total: '0' }, { amounts: ['980'], total: '490' }] })
    expect((accountDetail(alone, kameoSek) as P2PDetail).book).toMatchObject({ currencies: ['SEK'], fx: [] })

    // Valued by components, each currency's total is that currency's part of the account: both count, each at its
    // own rate, and the account is worth what its loan book adds up to.
    const kameoParts = await account('Kameo parts', { ...p2p, mode: 'components', currencies: ['SEK', 'NOK'] })
    const partsRequest = { files: [upload('kameo-transactions.csv')], named: { format: 'kameo-transactions', mapping: { 'kameo:SEK': kameoParts, 'kameo:NOK': kameoParts } } }
    const partsPreview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', partsRequest)
    expect(partsPreview.notes.filter(n => n.startsWith('Kameo parts'))).toEqual([])
    await ok<NamedImportResult>('POST', '/api/imports/named', { ...partsRequest, token: partsPreview.token })
    const partsObs = (await client.db.select().from(schema.observation)).filter(o => o.accountId === kameoParts && o.sourceKind === 'import')
    expect(partsObs.every(o => o.scope === 'pocket')).toBe(true)
    expect([...new Set(partsObs.map(o => o.unit))].sort()).toEqual(['NOK', 'SEK'])
    const parts = accountDetail(await after(), kameoParts) as P2PDetail
    expect(parts.value).toBe('7535')
    expect(parts.book!.balances.at(-1)).toMatchObject({ amounts: ['7045', '980'], total: '7535' })
    // The same file into the account valued as one total counts one currency only (here the NOK total, the latest row).
    expect(['490', '7045']).toContain((accountDetail(await after(), kameoBoth) as P2PDetail).value)
    // The way out for such an account: value it by components from its opening date and commit the same file again.
    // The totals stored before stay, uncounted; each currency's total is stored again as its part.
    await ok('PATCH', `/api/accounts/${kameoBoth}`, { mode: 'components', modeFrom: '2025-01-01' })
    const again = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', bothRequest)
    expect(again.notes.filter(n => n.startsWith('Kameo both is valued'))).toEqual([])
    await ok<NamedImportResult>('POST', '/api/imports/named', { ...bothRequest, token: again.token })
    const repaired = accountDetail(await after(), kameoBoth) as P2PDetail
    expect(repaired.value).toBe('7535')
    expect(repaired.history.map(month => month.value).slice(0, 3)).toEqual(['10000', '7535', '7535'])

    const fpSek = await account('FundingPartner SEK', p2p)
    const fpEur = await account('FundingPartner EUR', { ...p2p, currencies: ['EUR'] })
    const f = await importTwice([upload('fundingpartner-SEK.xlsx'), upload('fundingpartner-EUR.xlsx')], key => key === 'fundingpartner:SEK' ? fpSek : fpEur)
    expect(f.inspected.format).toBe('fundingpartner-transactions')
    expect(f.result.linked).toBe(2)
    const fpTotals = (await client.db.select().from(schema.observation)).filter(o => o.accountId === fpSek)
    expect(fpTotals.map(o => [o.scope, o.effectiveDate, Number(o.amount)]).sort().at(-1)).toEqual(['account_total', '2025-03-31', 15190])

    const revolut = await account('Revolut', { mode: 'components', type: 'multi_currency', currencies: ['SEK', 'EUR'] })
    const vault = await account('Revolut vault')
    // Revolut names its files by the period asked for; that period counts as complete, months without rows too (D-0031).
    const r = await importTwice([upload('revolut-SEK.csv', named, 'account-statement_2025-01-01_2025-06-30_sv-se_0a1b2c.csv'),
      upload('revolut-EUR.csv', named, 'account-statement_2025-01-01_2025-06-30_sv-se_3d4e5f.csv')], key => key === 'revolut:sparande|SEK' ? vault : revolut)
    const covered = (await client.db.select().from(schema.coverageInterval)).filter(c => c.accountId === revolut || c.accountId === vault)
    expect(covered.map(c => [c.accountId === revolut ? 'revolut' : 'vault', c.from, c.to]).sort())
      .toEqual([['revolut', '2025-01-01', '2025-06-30'], ['vault', '2025-01-01', '2025-06-30']])
    expect(r.inspected.ownNames).toEqual(['Test Person'])
    expect(r.inspected.sources.map(s => s.key)).toEqual(['revolut:aktuellt|EUR', 'revolut:aktuellt|SEK', 'revolut:sparande|SEK'])
    expect(r.preview.links).toMatchObject([{ account: 'Revolut', amount: '-100', other: { account: 'Revolut vault', stored: false } }])
    const pockets = (await client.db.select().from(schema.observation)).filter(o => o.accountId === revolut)
    expect(pockets.every(o => o.scope === 'pocket')).toBe(true)
  }, 60_000)

  it('links a transfer to the other leg imported earlier', async () => {
    const a = await account('Portfolio A', { reportingClass: 'p2p' })
    const b = await account('Portfolio B', { reportingClass: 'p2p' })
    const files = [upload('savelend-primary.csv')]
    const first = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files })
    const r1 = { files, named: { format: first.format, mapping: { 'savelend:primary': a }, reconstruct: false } }
    const p1 = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', r1)
    await ok('POST', '/api/imports/named', { ...r1, token: p1.token })
    const r2 = { files: [upload('savelend-andra-depa.csv')], named: { format: 'savelend-transactions', mapping: { 'savelend:andra-depa': b }, reconstruct: false } }
    const p2 = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', r2)
    expect(p2.links).toMatchObject([{ account: 'Portfolio B', amount: '1000', other: { account: 'Portfolio A', date: '2025-02-15', stored: true } }])
    const result = await ok<NamedImportResult>('POST', '/api/imports/named', { ...r2, token: p2.token })
    expect(result.linked).toBe(2)
    const legs = (await client.db.select().from(schema.movement)).filter(m => [a, b].includes(m.accountId) && m.description === 'Depåöverföring')
    expect(legs).toHaveLength(2)
    expect(legs[0]!.transferGroup).toBeTruthy()
    expect(legs[0]!.transferGroup).toBe(legs[1]!.transferGroup)
    expect(legs.every(l => l.flowType === 'transfer')).toBe(true)
    expect((await ok<NamedImportPreview>('POST', '/api/imports/named/preview', r2)).links).toEqual([])
  })

  it('reconstructs month ends from an anchor and leaves months with a manual value alone', async () => {
    const id = await account('P2P anchored', { reportingClass: 'p2p', openedOn: '2025-01-01' })
    // Manual (statement) value for January: deposits plus two interest rows; lending moves cash into principal at cost.
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-01', balance: '5000.8226' })
    const files = [upload('savelend-primary.csv')]
    const request = { files, named: { format: 'savelend-transactions', mapping: { 'savelend:primary': id }, linkTransfers: false } }
    const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
    const plan = preview.reconstruction.find(r => r.accountId === id)!
    expect(plan).toMatchObject({ scope: 'account_total', anchor: { date: '2025-01-31', source: 'statement' }, kept: ['2025-01'] })
    expect(plan.months).toEqual([{ month: '2025-02', amount: '4001.0605', stored: false }])
    const result = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: preview.token })
    expect(result.reconstructed).toBe(1)
    const rows = (await client.db.select().from(schema.observation)).filter(o => o.accountId === id)
    expect(rows.map(o => [o.effectiveDate, o.sourceKind, Number(o.amount)]).sort()).toEqual([
      ['2025-01-31', 'statement', 5000.8226], ['2025-02-28', 'reconstructed', 4001.0605],
    ])
    expect(rows.find(o => o.sourceKind === 'reconstructed')).toMatchObject({ confidence: 'estimated', sourceScope: 'reconstructed:savelend-transactions' })

    // A manual value entered later for February wins; a re-import does not add a competing reconstruction.
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-02', balance: '4001.00' })
    const again = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
    expect(again.reconstruction.find(r => r.accountId === id)).toMatchObject({ kept: ['2025-01', '2025-02'], months: [] })
    expect(again.reconstructed).toBe(0)
  })

  it('an entered anchor works without stored values', async () => {
    const id = await account('P2P entered', { reportingClass: 'p2p', openedOn: '2025-01-01' })
    const named = { format: 'savelend-transactions', mapping: { 'savelend:primary': id }, linkTransfers: false }
    const files = [upload('savelend-primary.csv')]
    const bare = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', { files, named })
    expect(bare.reconstruction[0]).toMatchObject({ anchor: null, reason: expect.stringMatching(/No balance/) })
    const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview',
      { files, named: { ...named, anchors: [{ key: `${id}|SEK`, date: '2025-02-28', amount: '4001.0605' }] } })
    expect(preview.reconstruction[0]!.months.map(m => [m.month, m.amount])).toEqual([['2025-01', '5000.8226'], ['2025-02', '4001.0605']])
  })

  it('own names: default to the person names, can be replaced, and decide which transfers are own', async () => {
    const files = ['wise-EUR.csv', 'wise-SEK.csv'].map(f => upload(f))
    const flowOf = async (accountId: string) => (await client.db.select().from(schema.movement))
      .find(m => m.accountId === accountId && m.description.startsWith('Sent money to'))!.flowType
    const run = async (name: string, ownNames?: string[]) => {
      const id = await account(name, { mode: 'components', type: 'multi_currency', currencies: ['EUR', 'SEK'] })
      const request = { files, named: { format: 'wise-statement', mapping: { 'wise|EUR': id, 'wise|SEK': id }, reconstruct: false, ...(ownNames ? { ownNames } : {}) } }
      const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
      const result = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: preview.token })
      return { id, request, preview, result }
    }
    const inspected = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files })
    expect(inspected.ownNames).toEqual(['Test Person'])
    expect((await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files, ownNames: [' Other Name ', 'other name', 'Second'] })).ownNames)
      .toEqual(['Other Name', 'Second'])
    expect((await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files: [upload('avanza-transactions.csv')] })).ownNames).toBeUndefined()
    expect((await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files: [upload('paypal-activity.csv')] })).ownNames).toEqual(['Test Person'])

    const byDefault = await run('Wise default names')
    expect(await flowOf(byDefault.id)).toBe('transfer') // the fixture's payee is the person entity's name
    const other = await run('Wise other names', ['Someone Else'])
    expect(await flowOf(other.id)).toBe('spending')
    expect(other.preview.token).not.toBe(byDefault.preview.token)
    const none = await run('Wise no names', [])
    expect(await flowOf(none.id)).toBe('spending')
    const explicit = await run('Wise explicit names', ['test person'])
    expect(await flowOf(explicit.id)).toBe('transfer')

    // The names are part of the approved options: a changed list needs a new preview, and the archive keeps them.
    const changed = { ...other.request, named: { ...other.request.named, ownNames: ['Test Person'] }, token: other.preview.token }
    expect((await call('POST', '/api/imports/named', changed)).status).toBe(409)
    const reparsed = await ok<ReparseResponse>('POST', '/api/imports/archive/reparse', { importId: byDefault.result.importId })
    expect((reparsed.options as { ownNames?: string[] }).ownNames).toBeUndefined()
    for (const ownNames of ['Test Person', [''], [1], Array.from({ length: 21 }, (_, i) => `Name ${i}`)]) {
      expect((await call('POST', '/api/imports/named/preview', { ...other.request, named: { ...other.request.named, ownNames } })).status).toBe(400)
      expect((await call('POST', '/api/imports/named/inspect', { files, ownNames })).status).toBe(400)
    }
  })

  it('Montrose and Avanza store month-end holdings and trade prices with the month-end toggle off; a total stays the value', async () => {
    const built = new Date('2026-02-10T12:00:00Z')
    const text = (content: string, fileName: string) => ({ fileName, content: Buffer.from(content, 'utf8').toString('base64') })
    const broker = { reportingClass: 'broker', type: 'isk', mode: 'total' }
    const montrose = await account('Holdings ISK', broker)
    await ok('POST', `/api/accounts/${montrose}/values`, { month: '2026-01', balance: '5000' })
    const before = accountDetail(await buildModel(client, built), montrose) as BrokerDetail
    expect(before).toMatchObject({ kind: 'broker', value: '5000', holdings: [] })

    const m = await importTwice([text(MONTROSE_HOLDINGS, 'holdings-montrose.csv')], () => montrose, { reconstruct: false })
    expect(m.preview).toMatchObject({ reconstructed: 0, holdings: 7, prices: 4 })
    expect(m.preview.notes).toContain('Holdings ISK is valued as one total; its holdings are shown on the account page and not counted')
    expect(m.result).toMatchObject({ holdings: 7, prices: 4 })
    const rows = (await client.db.select().from(schema.observation)).filter(o => o.accountId === montrose && o.scope === 'position')
    expect(rows.map(o => [o.effectiveDate, o.unit, o.status, o.quantity === null ? null : Number(o.quantity)]).sort()).toEqual([
      ['2025-01-31', 'SE0000000901', 'value', 12.3456], ['2025-01-31', 'XS0000000001', 'value', 10],
      ['2025-02-28', 'SE0000000901', 'value', 18.8456], ['2025-02-28', 'XS0000000001', 'value', 10],
      ['2025-03-31', 'SE0000000901', 'value', 18.8456], ['2025-03-31', 'XS0000000001', 'explicit_zero', null],
      ['2025-04-30', 'SE0000000901', 'value', 18.8456],
    ])
    expect(rows.every(o => o.sourceKind === 'reconstructed' && o.confidence === 'estimated' && o.sourceScope === 'holdings:montrose-transactions')).toBe(true)
    const instruments = (await client.db.select().from(schema.instrument)).filter(i => ['SE0000000901', 'XS0000000001'].includes(i.symbol))
    expect(instruments.map(i => [i.symbol, i.name, i.kind, i.quoteUnit]).sort()).toEqual([
      ['SE0000000901', 'Exempel Global', 'fund', 'SEK'], ['XS0000000001', 'Exempel ETP Guld', 'security', 'SEK'],
    ])
    const prices = (await client.db.select().from(schema.price)).filter(p => instruments.some(i => i.id === p.instrumentId))
    expect(prices.map(p => [p.effectiveDate, p.provider, p.unit, Number(p.amount)]).sort()).toEqual([
      ['2025-01-15', 'trade:montrose-transactions', 'SEK', 101.25], ['2025-01-20', 'trade:montrose-transactions', 'SEK', 50],
      ['2025-02-25', 'trade:montrose-transactions', 'SEK', 103.5], ['2025-03-05', 'trade:montrose-transactions', 'SEK', 55],
    ])

    // The total is still the valued figure; the holdings come from the latest month end, valued at the last trade price.
    const after = accountDetail(await buildModel(client, built), montrose) as BrokerDetail
    expect(after.value).toBe(before.value)
    expect(after.history.map(h => h.value)).toEqual(before.history.map(h => h.value))
    // What the fund at that price leaves of the total is not cash: no cash balance is on record. It is named for
    // what it is, and the page can say that the price is the fund's last trade, of February 2025.
    expect(after.holdings.map(h => [h.name, h.kind, h.units, h.price, h.value, h.rest, h.priced])).toEqual([
      ['Exempel Global', 'Fund', '18.8456', '103.5', '1951', undefined, '2025-02-25'],
      ['Price change and cash', undefined, null, null, '3049', 'unexplained', undefined],
    ])
    expect(after.pricing).toEqual({ from: '2025-02-25', to: '2025-02-25', lastTrade: true })
    expect(after.series.map(s => s.label)).toEqual(['Exempel Global', 'Exempel ETP Guld', 'Price change and cash'])

    // Avanza: a fund and a share in another currency, sold in full; only the fund is held at the last month end.
    const avanza = await account('Holdings Avanza ISK', broker)
    const a = await importTwice([text(AVANZA_HOLDINGS, 'holdings-avanza.csv')], () => avanza, { reconstruct: false })
    expect(a.preview).toMatchObject({ holdings: 5, prices: 4 })
    const detail = accountDetail(await buildModel(client, built), avanza) as BrokerDetail
    expect(detail.holdings.map(h => [h.name, h.kind, h.units, h.price, h.rest])).toEqual([
      ['Testfond Sverige', 'Fund', '5', '160', undefined], ['Price change and cash', undefined, null, null, 'unexplained'],
    ])
    expect(detail.holdings.some(h => h.name === 'Cash')).toBe(false)

    // Turned off, nothing is stored for holdings.
    const off = await account('Holdings off', broker)
    const request = { files: [text(MONTROSE_HOLDINGS, 'holdings-montrose.csv')], named: { format: 'montrose-transactions', mapping: { 'montrose:9100001': off }, holdings: false } }
    const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
    expect(preview).toMatchObject({ holdings: 0, prices: 0 })
  }, 60_000)

  it('rejects unknown sources, mixed formats and an empty mapping', async () => {
    const files = [upload('paypal-activity.csv')]
    expect((await call('POST', '/api/imports/named/preview', { files, named: { format: 'paypal-activity', mapping: { 'nope|SEK': 'x' } } })).status).toBe(400)
    expect((await call('POST', '/api/imports/named/preview', { files, named: { format: 'paypal-activity', mapping: {} } })).status).toBe(400)
    expect((await call('POST', '/api/imports/named/inspect', { files: [...files, upload('wise-EUR.csv')] })).status).toBe(422)
    const plain = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files: [upload('bank-iso.csv', generic)] })
    expect(plain.format).toBeNull()
  })
})

describe('format list and labels', () => {
  it('the entry context lists every named format of the importer registry', async () => {
    const { importFormats } = await ok<EntryContext>('GET', '/api/entry/context')
    expect(importFormats.map(f => f.id)).toEqual([...NAMED_FORMATS])
    expect(importFormats.map(f => f.institution)).toEqual(
      ['Avanza', 'SaveLend', 'Wise', 'PayPal', 'eToro', 'Montrose', 'Kameo', 'FundingPartner', 'Revolut',
        'Skandia', 'Northmill', 'Länsförsäkringar', 'Froda', 'Fedelta'])
    for (const format of importFormats) expect(format.label).toBe(NAMED_FORMAT_INFO[format.id].label)
  })

  it('archive labels come from the registry; an unknown parser id is put in words', () => {
    for (const id of NAMED_FORMATS) expect(importLabel(id)).toBe(NAMED_FORMAT_INFO[id].institution)
    expect(importLabel('etoro-statement/account-activity')).toBe('eToro')
    expect(importLabel('generic-csv')).toBe('CSV')
    expect(importLabel('sie4')).toBe('SIE4')
    expect(importLabel('demo-p2p-statement')).toBe('Demo p2p statement')
  })
})

describe('raw-file archive', () => {
  it('stores each committed file encrypted; it decrypts, re-parses and re-commits as a no-op', async () => {
    const id = await account('Archive EUR', { currencies: ['EUR'] })
    const file = upload('bank-iso.csv', generic)
    const request = { ...file, parser: 'csv', csv: { accountId: id,
      mapping: { date: 'Date', description: 'Description', counterparty: 'Counterparty', debit: 'Debit', credit: 'Credit', currency: 'Currency' } } }
    const preview = await ok<ImportPreview>('POST', '/api/imports/preview', request)
    const committed = await ok<ImportResult>('POST', '/api/imports', { ...request, token: preview.token })

    const [row] = (await client.db.select().from(schema.importFile)).filter(f => f.id === committed.importId)
    expect(row).toMatchObject({ keyVersion: 't1', parserVersion: expect.any(String), archivedPath: `${preview.checksum.slice(0, 2)}/${preview.checksum}.wfa` })
    const envelope = readFileSync(join(archive, row!.archivedPath!))
    expect(envelope.includes(Buffer.from('Counterparty'))).toBe(false)
    const ring = parseKeyRing(`t1:${MASTER}`)
    const payload = JSON.parse(decryptEnvelope(envelope, ring, row!.checksum).toString('utf8'))
    expect(Buffer.from(payload.files[0].content, 'base64').equals(readFileSync(join(generic, 'bank-iso.csv')))).toBe(true)
    expect(payload).toMatchObject({ parser: 'csv', parserId: 'generic-csv', options: { accountId: id } })
    expect(() => decryptEnvelope(envelope, ring, 'another-checksum')).toThrow(/authentication/)
    const tampered = Buffer.from(envelope)
    tampered[tampered.length - 1]! ^= 1
    expect(() => decryptEnvelope(tampered, ring, row!.checksum)).toThrow(/authentication/)

    const list = await ok<ArchiveListResponse>('GET', '/api/imports/archive')
    expect(list.imports.find(i => i.id === committed.importId)).toMatchObject({ archived: true, keyVersion: 't1', label: 'CSV' })
    const reparsed = await ok<ReparseResponse>('POST', '/api/imports/archive/reparse', { importId: committed.importId })
    expect(reparsed).toMatchObject({ parser: 'csv', fileNames: ['bank-iso.csv'], preview: { token: preview.token, alreadyImported: true } })
    const again = await ok<ImportResult>('POST', '/api/imports', { parser: 'csv', csv: reparsed.options, archiveId: committed.importId, token: reparsed.preview.token })
    expect(again).toMatchObject({ importId: committed.importId, inserted: { movements: 0, observations: 0 } })
  })

  it('named imports archive their files and re-parse with the stored mapping', async () => {
    const id = await account('Archive PayPal', { mode: 'components', currencies: ['SEK'] })
    const files = [upload('paypal-activity.csv')]
    const inspected = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files })
    // A fresh account for the same source gives new rows; the file is already archived from the earlier test.
    const request = { files, named: { format: 'paypal-activity', mapping: Object.fromEntries(inspected.sources.map(s => [s.key, id])) } }
    const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
    const result = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: preview.token })
    expect(result.archived).toBe(true)
    const reparsed = await ok<ReparseResponse>('POST', '/api/imports/archive/reparse', { importId: result.importId })
    expect(reparsed.parser).toBe('named')
    expect(reparsed.fileNames).toEqual(['paypal-activity.csv'])
  })

  it('records the coverage of archived imports again from their files, only when asked (D-0027)', async () => {
    const recorded = async () => (await client.db.select().from(schema.coverageInterval)).map(c => [c.accountId, c.from, c.to].join('|')).sort()
    const before = await recorded()
    expect(before.length).toBeGreaterThan(0)
    await client.db.delete(schema.coverageInterval)
    const dry = await ok<ArchiveCoverageResponse>('POST', '/api/imports/archive/coverage', {})
    expect(dry.applied).toBe(false)
    expect(await recorded()).toEqual([])
    expect(dry.imports.find(i => i.label === 'PayPal')?.months).toContainEqual({ account: 'PayPal', from: '2025-02', to: '2025-02' })
    // The archived file names still state their period (D-0031).
    expect(dry.imports.find(i => i.label === 'Revolut')?.months).toContainEqual({ account: 'Revolut', from: '2025-01', to: '2025-06' })
    // Wise's per-currency files of a yearly zip (`statement_<id>_<currency>_<from>_<to>`) state their year too.
    expect(dry.imports.filter(i => i.label === 'Wise').flatMap(i => i.months)).toContainEqual({ account: 'Wise', from: '2025-01', to: '2025-12' })
    expect(dry.imports.every(i => !i.error)).toBe(true)
    const applied = await ok<ArchiveCoverageResponse>('POST', '/api/imports/archive/coverage', { apply: true })
    expect(applied.applied).toBe(true)
    expect([...new Set(await recorded())]).toEqual([...new Set(before)])
    await ok<ArchiveCoverageResponse>('POST', '/api/imports/archive/coverage', { apply: true })
    expect((await recorded()).length).toBe(new Set(before).size)
    // Previews and a dry run keep the cached read model; commits and an applied run do not (plugins/db.ts).
    expect(KEEPS_READ_MODEL['POST /api/imports/named/preview']?.({})).toBe(true)
    expect(KEEPS_READ_MODEL['POST /api/imports/archive/coverage']?.(dry)).toBe(true)
    expect(KEEPS_READ_MODEL['POST /api/imports/archive/coverage']?.(applied)).toBe(false)
    expect(KEEPS_READ_MODEL['POST /api/imports/named']).toBeUndefined()
  })

  it('keys: a rotated ring still opens old files; production refuses to import without a key', async () => {
    const old = parseKeyRing(`v1:${randomBytes(32).toString('hex')}`)
    const sealed = encryptEnvelope(Buffer.from('synthetic'), old, 'ctx')
    const rotated = parseKeyRing(`v2:${randomBytes(32).toString('base64')},v1:${old.keys.get('v1')!.toString('base64')}`)
    expect(rotated.current).toBe('v2')
    expect(decryptEnvelope(sealed, rotated, 'ctx').toString()).toBe('synthetic')
    expect(() => parseKeyRing('short')).toThrow(/32 bytes/)
    expect(() => loadKeyRing({ env: {}, production: true })).toThrow(/WATCHFLOOR_MASTER_KEY is not set/)
    const dev = join(archive, 'dev.key')
    expect(loadKeyRing({ env: {}, production: false, devKeyFile: dev }).current).toBe('dev')
    writeFileSync(dev, 'dev:' + randomBytes(32).toString('base64'))
    expect(loadKeyRing({ env: {}, production: false, devKeyFile: dev }).source).toBe('dev-file')

    const env = process.env as Record<string, string | undefined>
    const before = { node: env.NODE_ENV, key: env.WATCHFLOOR_MASTER_KEY }
    env.NODE_ENV = 'production'
    delete env.WATCHFLOOR_MASTER_KEY
    resetArchiveConfig()
    try {
      const id = await account('Refused', { currencies: ['EUR'] })
      const file = upload('bank-iso.csv', generic, 'other-name.csv')
      const request = { ...file, parser: 'csv', csv: { accountId: id, mapping: { date: 'Date', debit: 'Debit', credit: 'Credit' } } }
      const preview = await ok<ImportPreview>('POST', '/api/imports/preview', request)
      const refused = await call<{ code: string, message: string }>('POST', '/api/imports', { ...request, token: preview.token })
      expect(refused).toMatchObject({ status: 409, body: { code: 'archive_unavailable', message: expect.stringMatching(/WATCHFLOOR_MASTER_KEY/) } })
      expect((await client.db.select().from(schema.movement)).filter(m => m.accountId === id)).toHaveLength(0)
    } finally {
      env.NODE_ENV = before.node
      env.WATCHFLOOR_MASTER_KEY = before.key
      resetArchiveConfig()
    }
  })
})
