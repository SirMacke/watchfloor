import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { schema, type Client } from '@watchfloor/db'
import type { NamedImportPreview, NamedImportResult, NamedInspectResponse } from '../shared/types/imports'
import type { CreatedResponse } from '../shared/types/write'
import { getCashflow } from '../server/services'
import { closeDatabase, initDatabase, invalidateReadModels } from '../server/services/db'
import { harness } from './harness'

// Synthetic PDF statements from the importers' fixtures (invented names, accounts and amounts). The clock is
// pinned after the fixtures' quarter so the cash-flow window covers it.
vi.setConfig({ testTimeout: 120_000 })
const fixtures = join(import.meta.dirname, '../../../packages/importers/test/named/fixtures')
const upload = (file: string) => ({ fileName: file, content: readFileSync(join(fixtures, file)).toString('base64') })

let client: Client
const { ok } = harness(() => client)

beforeAll(async () => {
  process.env.WATCHFLOOR_DEMO = '0'
  process.env.WATCHFLOOR_NOW = '2025-04-15T12:00:00+02:00'
  client = await initDatabase({ ephemeral: true, demo: false })
}, 180_000)
afterAll(async () => {
  await closeDatabase()
  delete process.env.WATCHFLOOR_NOW
  delete process.env.WATCHFLOOR_DEMO
})

async function account(name: string, holderId: string) {
  return (await ok<CreatedResponse>('POST', '/api/accounts', {
    name, type: 'current', holderId, institutionName: 'Skandia', reportingClass: 'cash', liquidityTier: 'immediate',
    freshnessDays: 45, openedOn: '2024-12-01', mode: 'total', currencies: ['SEK'],
  })).id
}

describe('PDF bank statements', () => {
  it('import idempotently, link the own transfer, and fill the cash-flow categories', async () => {
    const person = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
    const main = await account('Skandia main', person)
    const savings = await account('Skandia savings', person)
    const files = [upload('skandia-statement.pdf'), upload('skandia-sparkonto.pdf')]

    const inspected = await ok<NamedInspectResponse>('POST', '/api/imports/named/inspect', { files })
    expect(inspected).toMatchObject({ format: 'skandia-statement', institution: 'Skandia', label: 'Skandia account statement (PDF)' })
    expect(inspected.sources.map(s => [s.key, s.label])).toEqual([
      ['skandia:91500000001', 'Skandia 9150-000.000-1'], ['skandia:91500000002', 'Skandia 9150-000.000-2'],
    ])
    const mapping = { 'skandia:91500000001': main, 'skandia:91500000002': savings }
    const request = { files, named: { format: inspected.format, mapping } }
    const preview = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
    expect(preview.counts.movements).toBe(16)
    expect(preview.links).toHaveLength(1)
    const result = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: preview.token })
    expect(result.inserted.movements).toBe(16)
    expect(result.linked).toBe(2)

    const again = await ok<NamedImportPreview>('POST', '/api/imports/named/preview', request)
    expect(again.duplicates.existing).toBe(preview.counts.movements + preview.counts.observations)
    const second = await ok<NamedImportResult>('POST', '/api/imports/named', { ...request, token: again.token })
    expect(second.inserted).toMatchObject({ movements: 0, observations: 0 })
    // The statements list every row of January to March: those months count as complete, once.
    const coverage = await client.db.select().from(schema.coverageInterval)
    expect(coverage.map(c => [c.accountId, c.from, c.to, c.complete]).sort()).toEqual([
      [main, '2025-01-01', '2025-03-31', true], [savings, '2025-01-01', '2025-03-31', true],
    ].sort())
    expect(preview.notes.some(n => n.includes('2025-01 to 2025-03'))).toBe(true)

    const rows = (await client.db.select().from(schema.movement)).filter(m => m.accountId === main)
    const by = (text: string) => rows.find(m => m.description.startsWith(text))!
    expect(by('Kortköp ICA')).toMatchObject({ flowType: 'spending', category: 'groceries' })
    expect(by('SPOTIFY')).toMatchObject({ flowType: 'spending', category: 'subscriptions' })
    expect(by('Skatteverket')).toMatchObject({ flowType: 'tax', category: null })
    expect(by('Avanza Bank')).toMatchObject({ flowType: 'transfer', category: null })
    expect(by('Kortavgift')).toMatchObject({ flowType: 'fee', category: 'fees' })
    expect(by('Överföring')).toMatchObject({ flowType: 'transfer', transferGroup: expect.any(String) })
    expect(by('Swish till')).toMatchObject({ flowType: 'spending', category: 'unclassified' })

    invalidateReadModels()
    const flow = await getCashflow()
    const labels = flow.categories.map(c => c.label)
    expect(labels).toEqual(expect.arrayContaining(['Groceries', 'Subscriptions', 'Fees', 'Unclassified']))
    // Tax, the own transfer and the investment are not spending.
    const january = flow.history.find(m => m.year === 2025 && m.month === 1)!
    // ICA, two Swish, the energy bill and Spotify less its refund (2 633,50), in whole kronor.
    expect(Number(january.spending)).toBe(Math.round(1234.5 + 250 + 250 + 899 + 129 - 129))
  })
})
