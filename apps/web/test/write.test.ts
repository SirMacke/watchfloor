import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  allCloseRevisions, companyStatement, createTestClient, loadValuationData, reportingOwners, revisionFromRow, schema, type Client,
} from '@watchfloor/db'
import { replay, valueMonth } from '@watchfloor/domain'
import type {
  CloseResult, CorrectionResult, CreatedResponse, EntryContext, ImportPreview, ImportResult, InspectResponse, MovementsResponse, ValueResult,
} from '../shared/types/write'
import { authorize, type AccessConfig } from '../server/utils/access'
import { WriteError } from '../server/write/errors'
import { matchRoute, mutationRejection, WRITE_ROUTES } from '../server/write/routes'

// Everything here is synthetic: invented accounts, the importers' fictional fixtures, a key pair made per run.
const fixtures = join(import.meta.dirname, '../../../packages/importers/test/fixtures')
const b64 = (file: string) => readFileSync(join(fixtures, file)).toString('base64')
const DEV: AccessConfig = { AUTH_MODE: 'dev', NODE_ENV: 'test' }
const LOCAL = { host: 'localhost:3000', peer: '127.0.0.1', origin: 'http://localhost:3000' }

let client: Client
let clock = Date.parse('2026-02-10T09:00:00Z')
const now = () => new Date(clock += 60_000)

interface Call { body?: unknown, headers?: Record<string, string>, config?: AccessConfig, keys?: Parameters<typeof authorize>[2], peer?: string }
/**
 * One request through the same steps as the server: the gate decision (`authorize`), the JSON check, then the
 * route table's handler on in-memory PGlite. Returns status and body.
 */
async function call<T = unknown>(method: string, url: string, { body, headers = {}, config = DEV, keys, peer = LOCAL.peer }: Call = {}) {
  const [path, search] = url.split('?') as [string, string | undefined]
  const origin = 'origin' in headers ? headers.origin : LOCAL.origin
  const decision = await authorize({ method, path, host: LOCAL.host, peer, origin, assertion: headers['cf-access-jwt-assertion'] }, config, keys)
  if (!decision.allow) return { status: decision.status, body: undefined as T }
  const contentType = 'content-type' in headers ? headers['content-type'] : body === undefined ? undefined : 'application/json'
  const rejected = mutationRejection(method, contentType)
  if (rejected) return { status: rejected.status, body: undefined as T }
  const route = matchRoute(method, path)
  if (!route) return { status: 404, body: undefined as T }
  try {
    const result = await route.handler({ db: client.db, actor: decision.identity?.subject ?? 'dev', params: route.params,
      body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)), query: Object.fromEntries(new URLSearchParams(search ?? '')), now })
    return { status: 200, body: JSON.parse(JSON.stringify(result)) as T }
  } catch (error) {
    if (error instanceof WriteError) return { status: error.status, body: error.body as T }
    throw error
  }
}
const ok = async <T>(method: string, url: string, body?: unknown) => {
  const response = await call<T>(method, url, { body })
  if (response.status !== 200) throw new Error(`${method} ${url} → ${response.status} ${JSON.stringify(response.body)}`)
  return response.body
}

beforeAll(async () => {
  client = await createTestClient()
  await client.migrate()
}, 120_000)
afterAll(() => client?.close())

let person = ''
async function setup() {
  if (person) return
  person = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
}
const account = async (name: string, extra: Record<string, unknown> = {}) => (await ok<CreatedResponse>('POST', '/api/accounts', {
  name, type: 'current', holderId: person, institutionName: 'Example Bank', reportingClass: 'cash', liquidityTier: 'immediate',
  freshnessDays: 45, openedOn: '2025-10-01', mode: 'total', currencies: ['SEK'], ...extra,
})).id

describe('write routes: accounts, manual values and closes', () => {
  it('creates, edits and closes accounts with pockets', async () => {
    await setup()
    const id = await account('Example Spending')
    const multi = await account('Example Multi', { mode: 'components', currencies: ['SEK', 'EUR'] })
    await ok('PATCH', `/api/accounts/${id}`, { name: 'Example Spending 2', freshnessDays: 30 })
    await ok('POST', `/api/accounts/${multi}/pockets`, { currency: 'usd' })
    const context = await ok<EntryContext>('GET', '/api/entry/context')
    const edited = context.accounts.find(a => a.id === id)!
    expect(edited).toMatchObject({ name: 'Example Spending 2', freshnessDays: 30, institution: 'Example Bank', mode: 'total' })
    expect(context.accounts.find(a => a.id === multi)!.pockets.map(p => p.currency)).toEqual(['EUR', 'SEK', 'USD'])
    expect(context.institutions.filter(i => i.name === 'Example Bank')).toHaveLength(1)
    await ok('POST', `/api/accounts/${multi}/close`, { closedOn: '2025-11-30' })
    expect((await ok<EntryContext>('GET', '/api/entry/context')).accounts.find(a => a.id === multi)!.closedOn).toBe('2025-11-30')
    expect((await call('POST', `/api/accounts/${id}/close`, { body: { closedOn: '2020-01-01' } })).status).toBe(400)
    expect((await call('POST', '/api/accounts', { body: { name: 'x' } })).status).toBe(400)
    expect((await call('PATCH', '/api/accounts/missing', { body: { name: 'x' } })).status).toBe(404)
  })

  it('account → manual value → close → correction → replay identical', async () => {
    await setup()
    const cash = await account('Example Savings')
    const crypto = await account('Example Wallet', { reportingClass: 'crypto', liquidityTier: 'days', freshnessDays: 7, mode: 'components',
      type: 'crypto_wallet', currencies: ['SEK'] })

    // The first test's open account gets an explicit zero; without evidence it would leave the month incomplete.
    const spending = (await ok<EntryContext>('GET', '/api/entry/context')).accounts.find(a => a.name === 'Example Spending 2')!.id
    const close = await ok<CloseResult>('POST', '/api/closes', { month: '2025-11' })
    expect(close.complete).toBe(false)
    for (const month of ['2025-12', '2026-01']) await ok('POST', `/api/accounts/${spending}/values`, { month, balance: '0' })

    const first = await ok<ValueResult>('POST', `/api/accounts/${cash}/values`, { month: '2025-12', balance: '1000.50', note: 'Synthetic statement' })
    expect(first).toEqual({ inserted: 1, duplicates: 0, corrections: 0, prices: 0 })
    expect(await ok('POST', `/api/accounts/${cash}/values`, { month: '2025-12', balance: '1000.50' }))
      .toMatchObject({ inserted: 0, duplicates: 1 })
    await ok('POST', `/api/accounts/${crypto}/values`, { month: '2025-12',
      holdings: [{ symbol: 'tbtc', name: 'Test coin', kind: 'token', quantity: '0.5', price: '400000', priceCurrency: 'SEK' }] })
    // Wrong shape for the account's mode, a future date, a month mismatch.
    expect((await call('POST', `/api/accounts/${cash}/values`, { body: { month: '2025-12', pockets: [] } })).status).toBe(400)
    expect((await call('POST', `/api/accounts/${cash}/values`, { body: { month: '2026-03', balance: '1' } })).status).toBe(400)
    expect((await call('POST', `/api/accounts/${cash}/values`, { body: { month: '2025-12', date: '2025-11-30', balance: '1' } })).status).toBe(400)

    const closed = await ok<CloseResult>('POST', '/api/closes', { month: '2025-12' })
    expect(closed).toMatchObject({ month: '2025-12', revision: 1, complete: true, unchanged: false })
    expect(Number(closed.net)).toBe(1000.5 + 200000)
    expect((await call('POST', '/api/closes', { body: { month: '2025-12' } })).status).toBe(409)
    expect((await call('POST', '/api/closes', { body: { month: '2026-03' } })).status).toBe(400)

    // A late correction of December: a new observation revision, then a superseding close revision.
    const fix = await ok<ValueResult>('POST', `/api/accounts/${cash}/values`, { month: '2025-12', balance: '1100' })
    expect(fix).toMatchObject({ inserted: 1, corrections: 1 })
    expect((await call('POST', '/api/closes/corrections', { body: { reason: '' } })).status).toBe(400)
    const correction = await ok<CorrectionResult>('POST', '/api/closes/corrections', { reason: 'Late statement for December' })
    expect(correction.published).toEqual([{ month: '2025-12', revision: 2, net: expect.any(String) }])
    expect(correction.unchanged).toEqual(['2025-11'])
    expect(Number(correction.published[0]!.net)).toBe(1100 + 200000)
    // Nothing changed since: a second correction publishes nothing.
    expect(await ok('POST', '/api/closes/corrections', { reason: 'Again' })).toMatchObject({ published: [], unchanged: ['2025-11', '2025-12'] })

    await ok('POST', `/api/accounts/${cash}/values`, { month: '2026-01', balance: '1200' })
    expect(await ok<CloseResult>('POST', '/api/closes', { month: '2026-01' })).toMatchObject({ revision: 1, complete: true })

    const rows = await allCloseRevisions(client.db)
    expect(rows.map(r => [r.month, r.revisionNo])).toEqual([['2025-11-01', 1], ['2025-12-01', 1], ['2025-12-01', 2], ['2026-01-01', 1]])
    for (const [i, row] of rows.entries()) {
      const revision = revisionFromRow(row, rows[i - 1]?.month === row.month ? rows[i - 1] : undefined)!
      expect(replay(revision).identical).toBe(true)
    }
    expect((rows[0]!.results as { state: string }).state).toBe('unknown')
    expect((rows[1]!.results as { net: number }).net).toBe(201000.5)
    expect((rows[2]!.results as { net: number }).net).toBe(201100)
    const revision2 = revisionFromRow(rows[2]!, rows[1])!
    expect(revision2.supersedes).toBe(revisionFromRow(rows[1]!)!.id)

    const closes = (await ok<EntryContext>('GET', '/api/entry/context')).closes
    expect(closes.map(c => [c.month, c.revision, c.engine])).toEqual([['2026-01', 1, true], ['2025-12', 2, true], ['2025-11', 1, true]])
  }, 60_000)

  it('records an audit event without amounts for every mutation', async () => {
    const events = await client.db.select().from(schema.auditEvent)
    expect(events.length).toBeGreaterThan(10)
    expect(Object.keys(events[0]!).sort()).toEqual(['actorId', 'createdAt', 'eventType', 'id', 'targetId'])
    expect(new Set(events.map(e => e.eventType))).toEqual(new Set(['entity.created', 'account.created', 'account.updated', 'pocket.created',
      'account.closed', 'observation.entered', 'observation.corrected', 'close.published', 'close.corrected']))
    // The target is an id or nothing, never an amount. (Searching ids for digits misfired: a random UUID can hold "1000".)
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    expect(events.filter(e => e.actorId !== 'dev' || (e.targetId !== null && !uuid.test(e.targetId)))).toEqual([])
  })
})

describe('write routes: company link and ownership', () => {
  const companyAccount = (name: string, extra: Record<string, unknown> = {}) => account(name, { type: 'company_equity', reportingClass: 'company',
    liquidityTier: 'illiquid', freshnessDays: 62, ...extra })
  const owned = async (id: string) => {
    const data = await loadValuationData(client.db)
    const ownerIds = reportingOwners(data)
    const valued = valueMonth({ month: '2025-12', inputCutoff: '2026-06-30T00:00:00Z', data,
      policy: { version: 'test', baseCurrency: 'SEK', timezone: 'Europe/Stockholm', ...(ownerIds ? { ownerIds } : {}) } })
    return valued.accounts.find(a => a.accountId === id)!.value
  }

  it('links a company account to its company and values it at the holder\'s share', async () => {
    await setup()
    const firm = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Example Firma AB', kind: 'company' })).id
    const other = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Example Holding AB', kind: 'company' })).id
    const partner = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Partner', kind: 'person' })).id
    const id = await companyAccount('Example shares', { companyId: firm })
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-12', balance: '1000' })
    const context = await ok<EntryContext>('GET', '/api/entry/context')
    expect(context.accounts.find(a => a.id === id)!.companyId).toBe(firm)
    expect(context.ownership).toEqual([])
    expect(await owned(id)).toBe('1000')

    const set = await ok<CreatedResponse>('PUT', `/api/entities/${firm}/ownership`, { holderId: person, percent: '50' })
    expect((await ok<EntryContext>('GET', '/api/entry/context')).ownership).toEqual([{ holderId: person, companyId: firm, percent: '50' }])
    expect(await owned(id)).toBe('500')
    // A new share corrects the same interest; numbers and decimal commas are accepted.
    expect((await ok<CreatedResponse>('PUT', `/api/entities/${firm}/ownership`, { holderId: person, percent: '33,3' })).id).toBe(set.id)
    expect(await owned(id)).toBe('333')
    await ok('PUT', `/api/entities/${firm}/ownership`, { holderId: person, percent: 100 })
    expect(await owned(id)).toBe('1000')
    await ok('PUT', `/api/entities/${firm}/ownership`, { holderId: person, percent: 60 })
    await ok('PUT', `/api/entities/${firm}/ownership`, { holderId: person, percent: 60 })

    const put = (path: string, body: unknown) => call<{ code: string, field?: string }>('PUT', path, { body })
    for (const percent of ['0', '-5', '100.01', 'abc', '1.123456789', undefined]) {
      expect((await put(`/api/entities/${firm}/ownership`, { holderId: person, percent })).status, String(percent)).toBe(400)
    }
    expect(await put(`/api/entities/${firm}/ownership`, { holderId: partner, percent: 41 })).toMatchObject({ status: 409, body: { code: 'share_exceeded', field: 'percent' } })
    expect((await put(`/api/entities/${firm}/ownership`, { holderId: partner, percent: 40 })).status).toBe(200)
    expect((await put(`/api/entities/${firm}/ownership`, { holderId: firm, percent: 10 })).status).toBe(400)
    expect((await put(`/api/entities/${firm}/ownership`, { holderId: 'missing', percent: 10 })).status).toBe(404)
    expect((await put(`/api/entities/${person}/ownership`, { holderId: partner, percent: 10 })).status).toBe(400)
    expect((await put('/api/entities/missing/ownership', { holderId: person, percent: 10 })).status).toBe(404)
    expect((await put(`/api/entities/${firm}/ownership`, { holderId: person, percent: 10, from: '2025-01-01' })).status).toBe(400)
    expect(await owned(id)).toBe('600')

    // The link: another company, none, and what it refuses.
    await ok('PATCH', `/api/accounts/${id}`, { companyId: other })
    expect(await owned(id)).toBe('1000') // no interest in the other company: the holder owns it all
    await ok('PATCH', `/api/accounts/${id}`, { companyId: null })
    expect((await ok<EntryContext>('GET', '/api/entry/context')).accounts.find(a => a.id === id)!.companyId).toBeNull()
    await ok('PATCH', `/api/accounts/${id}`, { companyId: firm })
    const patch = (body: unknown) => call<{ field?: string }>('PATCH', `/api/accounts/${id}`, { body })
    expect(await patch({ companyId: person })).toMatchObject({ status: 400, body: { field: 'companyId' } })
    expect(await patch({ companyId: 'missing' })).toMatchObject({ status: 404, body: { field: 'companyId' } })
    expect(await patch({ holderId: firm })).toMatchObject({ status: 400, body: { field: 'holderId' } })
    expect(await patch({ holderId: other, companyId: other })).toMatchObject({ status: 400, body: { field: 'companyId' } })
    const cash = await account('Example Plain')
    expect((await call('PATCH', `/api/accounts/${cash}`, { body: { companyId: firm } })).status).toBe(400)
    expect((await call('POST', '/api/accounts', { body: { name: 'Bad link', type: 'current', holderId: person, institutionName: 'Example Bank',
      reportingClass: 'cash', liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2025-10-01', mode: 'total', currencies: ['SEK'], companyId: firm } })).status).toBe(400)
    // Changing the class away from company drops the link instead of failing on the database check.
    await ok('PATCH', `/api/accounts/${id}`, { reportingClass: 'cash' })
    expect((await ok<EntryContext>('GET', '/api/entry/context')).accounts.find(a => a.id === id)!.companyId).toBeNull()

    const events = (await client.db.select().from(schema.auditEvent)).filter(e => e.eventType === 'ownership.set')
    expect(events.map(e => e.targetId)).toEqual([set.id, set.id, set.id, set.id, expect.any(String)]) // an unchanged share is not an event
    expect(await client.db.select().from(schema.ownershipInterest)).toHaveLength(2)
  })
})

describe('write routes: imports', () => {
  it('CSV: inspect, preview, commit; importing the file again is all duplicates', async () => {
    await setup()
    const id = await account('Example EUR account', { currencies: ['EUR'] })
    const file = { fileName: 'synthetic.csv', content: b64('bank-iso.csv') }
    const inspected = await ok<InspectResponse>('POST', '/api/imports/inspect', file)
    expect(inspected.columns).toEqual(['Date', 'Description', 'Counterparty', 'Debit', 'Credit', 'Currency'])
    expect(inspected.encoding).toBe('utf-8')
    const request = { ...file, parser: 'csv', csv: { accountId: id,
      mapping: { date: 'Date', description: 'Description', counterparty: 'Counterparty', debit: 'Debit', credit: 'Credit', currency: 'Currency' } } }
    const preview = await ok<ImportPreview>('POST', '/api/imports/preview', request)
    expect(preview).toMatchObject({ parser: 'csv', alreadyImported: false, duplicates: { existing: 0 } })
    expect(preview.counts.movements).toBeGreaterThan(3)
    expect(preview.dateRange?.from).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    expect((await call('POST', '/api/imports', { body: { ...request, token: 'wrong' } })).status).toBe(409)
    const committed = await ok<ImportResult>('POST', '/api/imports', { ...request, token: preview.token })
    expect(committed.inserted.movements).toBe(preview.counts.movements)
    expect(committed.duplicates).toBe(0)

    const again = await ok<ImportPreview>('POST', '/api/imports/preview', request)
    expect(again).toMatchObject({ alreadyImported: true, token: preview.token })
    expect(again.duplicates.existing).toBe(preview.counts.movements + preview.counts.observations)
    expect(again.sample.every(row => row.duplicate)).toBe(true)
    const second = await ok<ImportResult>('POST', '/api/imports', { ...request, token: again.token })
    expect(second).toMatchObject({ importId: committed.importId, inserted: { movements: 0, observations: 0 } })
    expect(second.duplicates).toBe(preview.counts.movements + preview.counts.observations)
    expect((await client.db.select().from(schema.importFile)).filter(f => f.parser === 'generic-csv')).toHaveLength(1)
  })

  it('CSV: a Windows-1252 file is detected at inspect and previews without naming the encoding', async () => {
    await setup()
    const id = await account('Example account')
    const text = 'Bokföringsdag;Text;Belopp\r\n2026-10-01;Överföring från Sparmål;1 200,50\r\n2026-10-02;Kafé Ö;-45,00\r\n'
    // Latin-1 and Windows-1252 agree on å, ä and ö; the bytes are not valid UTF-8.
    const file = { fileName: 'bank.csv', content: Buffer.from(text, 'latin1').toString('base64') }
    const inspected = await ok<InspectResponse>('POST', '/api/imports/inspect', file)
    expect(inspected).toMatchObject({ encoding: 'cp1252', delimiter: ';', columns: ['Bokföringsdag', 'Text', 'Belopp'] })
    expect(inspected.sample[0]![1]).toBe('Överföring från Sparmål')
    const csv = { accountId: id, mapping: { date: 'Bokföringsdag', description: 'Text', amount: 'Belopp' } }
    const detected = await ok<ImportPreview>('POST', '/api/imports/preview', { ...file, parser: 'csv', csv })
    expect(detected.counts.movements).toBe(2)
    expect(detected.sample.map(row => row.text)).toEqual(['Överföring från Sparmål', 'Kafé Ö'])
    // Naming the encoding the sample used gives the same rows; insisting on UTF-8 is still an error, not mojibake.
    const named = await ok<ImportPreview>('POST', '/api/imports/preview', { ...file, parser: 'csv', csv: { ...csv, encoding: inspected.encoding } })
    expect(named.sample).toEqual(detected.sample)
    const forced = await call('POST', '/api/imports/preview', { body: { ...file, parser: 'csv', csv: { ...csv, encoding: 'utf-8' } } })
    expect(forced.status).toBe(422)
  })

  it('CSV: a file that is not a statement stops at inspect', async () => {
    await setup()
    const unreadable = async (bytes: Buffer) => {
      const response = await call('POST', '/api/imports/inspect', { body: { fileName: 'file', content: bytes.toString('base64') } })
      return { status: response.status, ...(response.body as { code: string, message: string }) }
    }
    // Plain notes: no header row with columns.
    expect(await unreadable(Buffer.from('hello world\nthis is not a statement\n'))).toMatchObject({ status: 422, code: 'unreadable' })
    // Binary content (an unrecognised workbook, a PDF).
    expect(await unreadable(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 8, 0, 44, 59, 44, 59]))).toMatchObject({ status: 422, code: 'unreadable' })
    expect((await unreadable(Buffer.from('a\n'))).message).toMatch(/^Not a statement we can read/)
    // A trailing delimiter in the header row is still a statement.
    const trailing = await ok<InspectResponse>('POST', '/api/imports/inspect', { fileName: 'ok.csv', content: Buffer.from('Date;Amount;\n2026-10-01;10;\n').toString('base64') })
    expect(trailing.columns).toEqual(['Date', 'Amount', ''])
  })

  it('CSV: Swedish bank format with balances becomes movements and end-of-day totals', async () => {
    await setup()
    const id = await account('Example SEK account')
    const request = { fileName: 'synthetic.csv', content: b64('bank-swedish.csv'), parser: 'csv',
      csv: { accountId: id, encoding: 'cp1252', rowOrder: 'newest-first', mapping: { date: 'Bokföringsdag', amount: 'Belopp', description: 'Text', balance: 'Saldo' } } }
    const preview = await ok<ImportPreview>('POST', '/api/imports/preview', request)
    expect(preview.duplicates.inFile).toBe(1)
    const result = await ok<ImportResult>('POST', '/api/imports', { ...request, token: preview.token })
    expect(result.inserted.observations).toBe(preview.counts.observations)
    const observations = await client.db.select().from(schema.observation)
    expect(observations.filter(o => o.accountId === id).every(o => o.scope === 'account_total' && o.sourceScope === 'csv')).toBe(true)
  })

  it('CSV: a newest-first file with the default order stores the right closing balance; unclear numbers are not stored', async () => {
    await setup()
    const id = await account('Example newest first')
    const request = (rows: string[], options = {}) => ({ fileName: 'synthetic.csv', content: Buffer.from(['Datum;Text;Belopp;Saldo', ...rows].join('\n')).toString('base64'),
      parser: 'csv', csv: { accountId: id, encoding: 'utf-8', numberFormat: 'auto', rowOrder: 'oldest-first',
        mapping: { date: 'Datum', amount: 'Belopp', description: 'Text', balance: 'Saldo' }, ...options } })
    const newest = request(['2026-01-31;hyra;-900,00;100,00', '2026-01-31;lon;800,00;1000,00', '2026-01-30;mat;-50,00;200,00'])
    const preview = await ok<ImportPreview>('POST', '/api/imports/preview', newest)
    expect(preview.warnings).toMatchObject([{ code: 'row-order' }])
    await ok('POST', '/api/imports', { ...newest, token: preview.token })
    const stored = (await client.db.select().from(schema.observation)).filter(o => o.accountId === id)
    expect(stored.map(o => [o.effectiveDate, Number(o.amount)]).sort()).toEqual([['2026-01-30', 200], ['2026-01-31', 100]])

    const unclear = ['2026-01-29;rent;-1,200;4,500']
    expect(await ok('POST', '/api/imports/preview', request(unclear)))
      .toMatchObject({ counts: { movements: 0, observations: 0 }, warnings: [{ code: 'invalid-balance', line: 2 }, { code: 'invalid-amount', line: 2 }] })
    expect(await ok('POST', '/api/imports/preview', request(unclear, { numberFormat: 'decimal-dot' })))
      .toMatchObject({ sample: [{ amount: '-1200' }], warnings: [] })
  })

  it('refuses a typed figure whose comma can mean thousands or decimals', async () => {
    await setup()
    const id = await account('Example typed comma')
    const enter = (balance: string) => call('POST', `/api/accounts/${id}/values`, { body: { month: '2026-01', balance, currency: 'SEK' } })
    for (const balance of ['1,234', '-1,234', '−4,500', ' 12,345 ']) {
      expect(await enter(balance)).toMatchObject({ status: 400, body: { code: 'invalid_amount', field: 'balance', message: expect.stringMatching(/^Unclear number/) } })
    }
    for (const [balance, amount] of [['1 234,56', 1234.56], ['0,125', 0.125], ['1 234,567', 1234.567], ['4,5', 4.5], ['1234', 1234]] as const) {
      expect((await enter(balance)).status).toBe(200)
      expect((await client.db.select().from(schema.observation)).filter(o => o.accountId === id).map(o => Number(o.amount))).toContain(amount)
    }
  })

  it('SIE4: statement lines balance every month; contributions keep the conditional flag; re-import is a no-op', async () => {
    await setup()
    const equityAccount = await account('Example Company AB', { reportingClass: 'company', liquidityTier: 'illiquid', type: 'company_equity',
      openedOn: '2024-11-01', freshnessDays: 62 })
    const request = { fileName: 'synthetic.se', content: b64('ovningsbolaget-fiktiv-ab.se'), parser: 'sie4',
      sie: { holderId: person, accountId: equityAccount, conditional: true } }
    const preview = await ok<ImportPreview>('POST', '/api/imports/preview', request)
    expect(preview.company).toEqual({ name: 'Övningsbolaget Fiktiv AB', id: null })
    expect(preview.months!.length).toBe(14)
    expect(preview.months!.every(m => Number(m.difference) === 0)).toBe(true)
    const result = await ok<ImportResult>('POST', '/api/imports', { ...request, token: preview.token })
    expect(result.inserted.statementLines).toBe(preview.counts.statementLines)
    expect(result.inserted.contributions).toBe(1)

    const company = (await ok<EntryContext>('GET', '/api/entry/context')).entities.find(e => e.name === 'Övningsbolaget Fiktiv AB')!
    const lines = await companyStatement(client.db, company.id, '2024-11', '2025-12')
    const months = [...new Set(lines.map(l => l.periodMonth))]
    expect(months).toHaveLength(14)
    const ASSETS = ['fixedAssets', 'inventoryReceivables', 'shortTermInvestments', 'cashAndBank']
    const PNL = ['revenue', 'goods', 'otherExternal', 'personnel', 'depreciation', 'financial', 'tax']
    for (const month of months) {
      const rows = lines.filter(l => l.periodMonth === month)
      const sum = (filter: (section: string) => boolean) => rows.filter(l => filter(l.section)).reduce((t, l) => t + Number(l.amount), 0)
      const assets = sum(s => ASSETS.includes(s))
      const claims = sum(s => !ASSETS.includes(s) && !PNL.includes(s))
      expect(Math.abs(assets - claims)).toBeLessThan(0.005)
      const pnl = sum(s => PNL.includes(s))
      expect(pnl).toBeCloseTo(Number(preview.months!.find(m => m.month + '-01' === month)!.result), 2)
    }
    const contributions = await client.db.select().from(schema.shareholderContribution)
    expect(contributions).toMatchObject([{ companyEntityId: company.id, holderEntityId: person, conditional: true, amount: '50000.000000' }])

    const again = await ok<ImportPreview>('POST', '/api/imports/preview', request)
    expect(again).toMatchObject({ alreadyImported: true, company: { id: company.id } })
    const second = await ok<ImportResult>('POST', '/api/imports', { ...request, token: again.token })
    expect(second.inserted).toEqual({ movements: 0, observations: 0, statementLines: 0, contributions: 0 })
    expect(second.updated.statementLines).toBe(0)
  }, 60_000)
})

describe('write routes: tags, milestones, movements', () => {
  it('creates tags and milestones and tags a movement', async () => {
    const movements = await ok<MovementsResponse>('GET', '/api/entry/movements?month=2025-04')
    expect(movements.movements.length).toBeGreaterThan(0)
    const tag = (await ok<CreatedResponse>('POST', '/api/tags', { name: 'Example hobby' })).id
    expect((await ok<CreatedResponse>('POST', '/api/tags', { name: 'example HOBBY' })).id).toBe(tag)
    const target = movements.movements[0]!.id
    await ok('PUT', `/api/movements/${target}/tags`, { tagIds: [tag] })
    expect((await ok<MovementsResponse>('GET', '/api/entry/movements?month=2025-04')).movements.find(m => m.id === target)!.tagIds).toEqual([tag])
    expect((await call('PUT', `/api/movements/${target}/tags`, { body: { tagIds: ['nope'] } })).status).toBe(404)
    const milestone = (await ok<CreatedResponse>('POST', '/api/milestones', { date: '2025-04-02', label: 'Example start', tagId: tag })).id
    expect((await ok<EntryContext>('GET', '/api/entry/context')).milestones).toEqual([{ id: milestone, date: '2025-04-02', label: 'Example start', tagId: tag }])
    await ok('DELETE', `/api/milestones/${milestone}`)
    expect((await call('DELETE', `/api/milestones/${milestone}`)).status).toBe(404)
  })
})

describe('write routes: request gate', () => {
  const team = 'watchfloor-write.cloudflareaccess.com'
  const cloudflare: AccessConfig = { AUTH_MODE: 'cloudflare', NODE_ENV: 'production', CF_ACCESS_TEAM_DOMAIN: team, CF_ACCESS_AUD: 'synthetic-aud',
    WATCHFLOOR_ORIGINS: 'https://wf.example.test' }
  let keys: ReturnType<typeof createLocalJWKSet>
  let token = ''
  beforeAll(async () => {
    const pair = await generateKeyPair('RS256')
    keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k', alg: 'RS256' }] })
    token = await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuer(`https://${team}`).setAudience('synthetic-aud')
      .setSubject('synthetic-owner').setIssuedAt().setExpirationTime('5m').sign(pair.privateKey)
  })
  const tagBody = { name: 'Gate test' }

  it('rejects mutations without an Access assertion, with a bad one, or from another origin', async () => {
    const remote = { config: cloudflare, keys: () => keys, peer: '172.18.0.4', body: tagBody }
    expect((await call('POST', '/api/tags', { ...remote, headers: { origin: 'https://wf.example.test' } })).status).toBe(401)
    expect((await call('POST', '/api/tags', { ...remote, headers: { origin: 'https://wf.example.test', 'cf-access-jwt-assertion': 'forged' } })).status).toBe(401)
    expect((await call('POST', '/api/tags', { ...remote, headers: { origin: 'https://evil.example.test', 'cf-access-jwt-assertion': token } })).status).toBe(403)
    expect((await call('POST', '/api/tags', { ...remote, headers: { 'cf-access-jwt-assertion': token, origin: undefined as never } })).status).toBe(403)
    const accepted = await call<CreatedResponse>('POST', '/api/tags', { ...remote, headers: { origin: 'https://wf.example.test', 'cf-access-jwt-assertion': token } })
    expect(accepted.status).toBe(200)
    const [event] = (await client.db.select().from(schema.auditEvent)).filter(e => e.targetId === accepted.body.id)
    expect(event).toMatchObject({ eventType: 'tag.created', actorId: 'synthetic-owner' })
  })

  it('rejects cross-site mutations in dev mode and non-JSON bodies (CSRF)', async () => {
    expect((await call('POST', '/api/tags', { body: tagBody, headers: { origin: 'http://evil.example.test' } })).status).toBe(403)
    expect((await call('POST', '/api/tags', { body: tagBody, headers: { origin: undefined as never } })).status).toBe(403)
    expect((await call('POST', '/api/tags', { body: tagBody, headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(415)
    expect((await call('POST', '/api/tags', { body: tagBody, headers: { 'content-type': 'text/plain' } })).status).toBe(415)
    expect((await call('POST', '/api/tags', { body: tagBody, peer: '192.168.1.20' })).status).toBe(403)
    expect((await call('GET', '/api/entry/context', { headers: { origin: undefined as never } })).status).toBe(200)
  })
})

describe('write route files', () => {
  it('every route file is one line naming its table entry, and every entry has a file', () => {
    const root = join(import.meta.dirname, '../server/api')
    const files: string[] = []
    const walk = (dir: string) => readdirSync(dir).forEach(name => statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : files.push(join(dir, name)))
    walk(root)
    const found = new Map<string, string>()
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      const key = /writeRoute\('([^']+)'\)/.exec(text)?.[1]
      const method = /\.(get|post|put|patch|delete)\.ts$/.exec(file)?.[1]?.toUpperCase()
      if (!key) {
        expect(method, relative(root, file)).toBe('GET') // only the read routes are not write routes
        continue
      }
      const path = '/api/' + relative(root, file).replace(/\\/g, '/').replace(/\.(get|post|put|patch|delete)\.ts$/, '')
        .replace(/\/index$/, '').replace(/\[(\w+)\]/g, ':$1')
      expect(key).toBe(`${method} ${path}`)
      found.set(key, file)
    }
    expect([...found.keys()].sort()).toEqual(Object.keys(WRITE_ROUTES).sort())
  })
})

// Last in the file: these accounts have no values, and the tests above close months over every account.
describe('write routes: account slugs', () => {
  it('names an account by its slug, moves the slug with a rename and keeps the old one working', async () => {
    await setup()
    const created = await ok<CreatedResponse>('POST', '/api/accounts', {
      name: 'Sparkonto Östra', type: 'savings', holderId: person, institutionName: 'Example Bank', reportingClass: 'cash', liquidityTier: 'immediate',
      freshnessDays: 45, openedOn: '2025-10-01', mode: 'total', currencies: ['SEK'],
    })
    expect(created.slug).toBe('sparkonto-ostra')
    const slugOf = async () => (await ok<EntryContext>('GET', '/api/entry/context')).accounts.find(a => a.id === created.id)!.slug
    expect(await slugOf()).toBe('sparkonto-ostra')
    // The routes take the slug in place of the id.
    expect(await ok<CreatedResponse>('PATCH', '/api/accounts/sparkonto-ostra', { freshnessDays: 30 })).toEqual({ id: created.id, slug: 'sparkonto-ostra' })
    await ok('POST', '/api/accounts/sparkonto-ostra/values', { month: '2025-12', balance: '250' })
    // A rename gives a new slug; the old one still reaches the account.
    expect((await ok<CreatedResponse>('PATCH', `/api/accounts/${created.id}`, { name: 'Buffert' })).slug).toBe('buffert')
    expect(await slugOf()).toBe('buffert')
    expect((await ok<CreatedResponse>('PATCH', '/api/accounts/sparkonto-ostra', { freshnessDays: 45 })).id).toBe(created.id)
    await ok('POST', '/api/accounts/buffert/close', { closedOn: '2026-01-31' })
    await ok('POST', '/api/accounts/sparkonto-ostra/reopen', {})
    // The retired slug is not given to a new account of the old name.
    expect((await ok<CreatedResponse>('POST', '/api/accounts', {
      name: 'Sparkonto Östra', type: 'savings', holderId: person, institutionName: 'Example Bank', reportingClass: 'cash', liquidityTier: 'immediate',
      freshnessDays: 45, openedOn: '2025-10-01', mode: 'total', currencies: ['SEK'],
    })).slug).toBe('sparkonto-ostra-2')
    // An account cannot take the words the class pages used to answer to.
    expect((await ok<CreatedResponse>('POST', '/api/accounts', {
      name: 'Crypto', type: 'crypto_wallet', holderId: person, institutionName: 'Example Wallets', reportingClass: 'crypto', liquidityTier: 'days',
      freshnessDays: 7, openedOn: '2025-10-01', mode: 'total', currencies: ['SEK'],
    })).slug).toBe('crypto-2')
  })
})
