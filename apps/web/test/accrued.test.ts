// Accrued interest through the write API (D-0030): a value entered with its accrued part, and the helper that
// splits values whose note names one. Synthetic accounts and figures only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestClient, loadValuationData, schema, type Client } from '@watchfloor/db'
import { accountValue, valueMonth } from '@watchfloor/domain'
import type { AccruedNotesResponse, CreatedResponse, ValueResult } from '../shared/types/write'
import { parseAccruedNote } from '../server/write/accrued'
import { harness } from './harness'

let client: Client
const { call, ok } = harness(() => client)
beforeAll(async () => {
  client = await createTestClient()
  await client.migrate()
}, 120_000)
afterAll(() => client?.close())

let person = ''
const account = async (name: string, extra: Record<string, unknown> = {}) => {
  person ||= (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
  return (await ok<CreatedResponse>('POST', '/api/accounts', {
    name, type: 'savings', holderId: person, institutionName: 'Example Bank', reportingClass: 'cash', liquidityTier: 'immediate',
    freshnessDays: 45, openedOn: '2025-01-01', mode: 'total', currencies: ['SEK'], ...extra,
  })).id
}
const rows = async (id: string) => (await client.db.select().from(schema.observation)).filter(row => row.accountId === id)
  .sort((a, b) => Date.parse(a.recordedAt.replace(' ', 'T')) - Date.parse(b.recordedAt.replace(' ', 'T')) || a.id.localeCompare(b.id))
const valued = async (id: string, month: string) =>
  accountValue(valueMonth({ month, inputCutoff: '2027-01-01T00:00:00Z', data: await loadValuationData(client.db) }), id)

describe('POST /api/accounts/:id/values with accrued interest', () => {
  it('stores the balance and the accrued part as one value with the accrued part named', async () => {
    const id = await account('Example Savings')
    const body = { month: '2025-10', balance: '10000', accrued: '150.50' }
    expect(await ok<ValueResult>('POST', `/api/accounts/${id}/values`, body)).toMatchObject({ inserted: 1, corrections: 0 })
    const [row] = await rows(id)
    expect(row).toMatchObject({ amount: '10150.500000', accrued: '150.500000', status: 'value', effectiveDate: '2025-10-31' })
    // The engine counts all of it and reports the accrued part apart.
    expect(await valued(id, '2025-10')).toMatchObject({ value: '10150.5', accrued: '150.5' })
    // Sending it again changes nothing; a different accrued part for the day is a correction.
    expect(await ok<ValueResult>('POST', `/api/accounts/${id}/values`, body)).toMatchObject({ inserted: 0, duplicates: 1 })
    expect(await ok<ValueResult>('POST', `/api/accounts/${id}/values`, { ...body, accrued: '151' })).toMatchObject({ inserted: 1, corrections: 1 })
    expect(await valued(id, '2025-10')).toMatchObject({ value: '10151', accrued: '151' })
  })

  it('takes an account whose whole value is interest that is not paid out', async () => {
    const id = await account('Example Emptied')
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-10', balance: '0', accrued: '214.35' })
    expect(await valued(id, '2025-10')).toMatchObject({ state: 'value', value: '214.35', accrued: '214.35' })
  })

  it('without an accrued part stores what it always stored', async () => {
    const id = await account('Example Plain')
    for (const accrued of [undefined, '', null, '0', 0]) {
      await ok('POST', `/api/accounts/${id}/values`, { month: '2025-10', balance: '250', ...(accrued === undefined ? {} : { accrued }) })
    }
    // One row: an empty or zero accrued part is the same value, with the fingerprint from before the field existed.
    const stored = await rows(id)
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ amount: '250.000000', accrued: null })
    expect('accrued' in await valued(id, '2025-10')).toBe(false)
  })

  it('refuses a negative accrued part, and one on an account that is not cash or takes components', async () => {
    const cash = await account('Example Refusals')
    expect(await call('POST', `/api/accounts/${cash}/values`, { month: '2025-10', balance: '100', accrued: '-5' }))
      .toMatchObject({ status: 400, body: { code: 'invalid_amount', field: 'accrued' } })
    const broker = await account('Example Depot', { type: 'brokerage', reportingClass: 'broker', liquidityTier: 'days' })
    expect(await call('POST', `/api/accounts/${broker}/values`, { month: '2025-10', balance: '100', accrued: '5' }))
      .toMatchObject({ status: 400, body: { code: 'mode', field: 'accrued' } })
    const multi = await account('Example Pockets', { mode: 'components' })
    expect(await call('POST', `/api/accounts/${multi}/values`, { month: '2025-10', pockets: [{ currency: 'SEK', amount: '100' }], accrued: '5' }))
      .toMatchObject({ status: 400, body: { code: 'mode', field: 'accrued' } })
    expect(await rows(broker)).toHaveLength(0)
  })
})

describe('parseAccruedNote', () => {
  it('reads the accrued part and the statement balance in the ways figures are written', () => {
    expect(parseAccruedNote('Statement balance 10150.00 incl. accrued interest 150.00 (statement 31 Oct)')).toEqual({ accrued: '150', balance: '10150' })
    expect(parseAccruedNote('Statement balance 214.35 incl. accrued interest 214.35')).toEqual({ accrued: '214.35', balance: '214.35' })
    expect(parseAccruedNote('statement balance 1 234,56 SEK including accrued interest of SEK 34,56')).toEqual({ accrued: '34.56', balance: '1234.56' })
    expect(parseAccruedNote('Statement balance 12,345.67 incl accrued interest 1,045.60.')).toEqual({ accrued: '1045.6', balance: '12345.67' })
    // A date after the figure is not part of it.
    expect(parseAccruedNote('Balance incl. accrued interest 214 2026-10-31')).toEqual({ accrued: '214' })
    expect(parseAccruedNote('incl. accrued interest 0.46 31 Oct')).toEqual({ accrued: '0.46' })
  })
  it('answers null when no accrued amount is named', () => {
    for (const note of [null, undefined, '', 'Statement 31 Oct', 'No accrued interest this year', 'incl. accrued interest (see statement)']) {
      expect(parseAccruedNote(note)).toBeNull()
    }
  })
})

describe('POST /api/values/accrued-notes', () => {
  const note = (balance: string, accrued: string) => `Statement balance ${balance} incl. accrued interest ${accrued} (synthetic statement)`
  let savings = '', mismatch = '', depot = ''

  it('a dry run lists the values and writes nothing', async () => {
    savings = await account('Example Notes')
    mismatch = await account('Example Mismatch')
    depot = await account('Example Notes Depot', { type: 'brokerage', reportingClass: 'broker', liquidityTier: 'days' })
    // Values as an instance stored them before the field existed: one total, the accrued part only in the note.
    await ok('POST', `/api/accounts/${savings}/values`, { month: '2025-10', balance: '5200.50', note: note('5200.50', '200.50') })
    await ok('POST', `/api/accounts/${savings}/values`, { month: '2025-11', balance: '214.35', note: note('214.35', '214.35') })
    await ok('POST', `/api/accounts/${mismatch}/values`, { month: '2025-10', balance: '900', note: note('950.00', '50.00') })
    await ok('POST', `/api/accounts/${mismatch}/values`, { month: '2025-11', balance: '40', note: note('40', '55') })
    await ok('POST', `/api/accounts/${depot}/values`, { month: '2025-10', balance: '700', note: note('700', '7') })
    // The other way such notes are written: the statement balance is what can be withdrawn, the accrued part on top.
    const onTop = await account('Example On Top')
    await ok('POST', `/api/accounts/${onTop}/values`, { month: '2025-10', balance: '10150', note: note('10000.00', '150.00') })
    const before = (await client.db.select().from(schema.observation)).length

    const dry = await ok<AccruedNotesResponse>('POST', '/api/values/accrued-notes', {})
    expect(dry).toMatchObject({ applied: false, inserted: 0 })
    expect(dry.found.filter(f => f.slug === 'example-notes').map(f => [f.date, f.total, f.accrued, f.available])).toEqual([
      ['2025-10-31', '5200.5', '200.5', '5000'], ['2025-11-30', '214.35', '214.35', '0'],
    ])
    expect(dry.found.filter(f => f.slug === 'example-on-top').map(f => [f.date, f.total, f.accrued, f.available])).toEqual([
      ['2025-10-31', '10150', '150', '10000'],
    ])
    expect(dry.skipped.map(s => [s.slug, s.date, s.reason]).sort()).toEqual([
      ['example-mismatch', '2025-10-31', 'The balance in the note differs from the stored value'],
      ['example-mismatch', '2025-11-30', 'The accrued amount is larger than the value'],
      ['example-notes-depot', '2025-10-31', 'Not a cash or savings account'],
    ])
    expect((await client.db.select().from(schema.observation)).length).toBe(before)
    expect('accrued' in await valued(savings, '2025-11')).toBe(false)
  })

  it('applying stores each value again with its accrued part and leaves the amount alone', async () => {
    const applied = await ok<AccruedNotesResponse>('POST', '/api/values/accrued-notes', { apply: true })
    expect(applied).toMatchObject({ applied: true, inserted: 3 })
    const stored = await rows(savings)
    expect(stored).toHaveLength(4)
    const split = stored.filter(row => row.accrued !== null)
    const october = split.find(row => row.effectiveDate === '2025-10-31')!, november = split.find(row => row.effectiveDate === '2025-11-30')!
    const original = stored.find(row => row.effectiveDate === '2025-10-31' && row.accrued === null)!
    // A revision of the original: same amount, date, source and note; the original stays as evidence.
    expect(october).toMatchObject({ amount: '5200.500000', accrued: '200.500000', revisionOf: original.id, sourceKind: original.sourceKind,
      sourceScope: original.sourceScope, reason: original.reason, effectiveDate: '2025-10-31' })
    expect(november).toMatchObject({ amount: '214.350000', accrued: '214.350000' })
    expect(await valued(savings, '2025-10')).toMatchObject({ value: '5200.5', accrued: '200.5' })
    expect(await valued(savings, '2025-11')).toMatchObject({ value: '214.35', accrued: '214.35' })
    // What was skipped is untouched.
    expect((await rows(mismatch)).every(row => row.accrued === null)).toBe(true)
    expect((await rows(depot)).every(row => row.accrued === null)).toBe(true)
  })

  it('a second run finds nothing new', async () => {
    const again = await ok<AccruedNotesResponse>('POST', '/api/values/accrued-notes', { apply: true })
    expect(again).toMatchObject({ applied: false, inserted: 0, found: [] })
    expect(again.already).toBeGreaterThanOrEqual(2)
    expect(await rows(savings)).toHaveLength(4)
  })

  it('leaves a value that a later one replaced, and rejects unknown fields', async () => {
    const id = await account('Example Replaced')
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-10', balance: '300', note: note('300', '3') })
    await ok('POST', `/api/accounts/${id}/values`, { month: '2025-10', balance: '310', note: 'Corrected from the yearly statement' })
    const dry = await ok<AccruedNotesResponse>('POST', '/api/values/accrued-notes', {})
    expect(dry.found.filter(f => f.slug === 'example-replaced')).toEqual([])
    expect(dry.skipped.find(s => s.slug === 'example-replaced')?.reason).toBe('A later value replaced this one')
    expect(await call('POST', '/api/values/accrued-notes', { run: true })).toMatchObject({ status: 400, body: { code: 'unknown_field' } })
  })
})
