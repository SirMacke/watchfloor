import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  assetsWithEvents, buildDemoDataset, buildPersona, companyStatement, createTestClient, datasetHash, demoClassTotals, insertCloseRevision,
  latestRevisions, listAccountsWithLatest, listMilestones, listTags, movementsForRange, observationsForRange, seedDemo, upsertObservations,
  type Client, type NewObservation,
} from '../src'
import { account, entity, institution } from '../src/schema'

const ROWS = (r: unknown) => (r as { rows?: unknown[] }).rows ?? (r as unknown[])

describe('migrations', () => {
  let client: Client
  beforeAll(async () => { client = await createTestClient(); await client.migrate() })
  afterAll(() => client.close())

  it('creates every table and is re-runnable', async () => {
    await client.migrate()
    const tables = ROWS(await client.db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' order by 1`))
      .map(r => (r as { table_name: string }).table_name)
    for (const name of ['person', 'entity', 'ownership_interest', 'institution', 'connection', 'account', 'account_valuation_mode', 'pocket',
      'instrument', 'observation', 'movement', 'movement_split', 'tag', 'movement_tag', 'milestone', 'rule', 'coverage_interval', 'price',
      'fx_rate', 'asset', 'asset_event', 'company_statement_line', 'shareholder_contribution', 'close_revision', 'import_file', 'audit_event',
      'plan', 'scenario', 'assumption', 'goal', 'loan_book_statement']) expect(tables).toContain(name)
  })

  it('upserts observations idempotently by source fingerprint', async () => {
    const db = client.db
    await db.insert(entity).values({ id: 'e1', name: 'Test Co', kind: 'company' })
    await db.insert(institution).values({ id: 'i1', name: 'Test Bank' })
    await db.insert(account).values({ id: 'a1', name: 'Test account', slug: 'test-account', type: 'current', holderEntityId: 'e1', institutionId: 'i1',
      reportingClass: 'cash', liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2025-01-01' })
    const rows: NewObservation[] = ['2025-01-31', '2025-02-28', '2025-03-31'].map((date, n) => ({ accountId: 'a1', scope: 'account_total',
      effectiveDate: date, amount: String(1000 + n), unit: 'SEK', sourceKind: 'import', sourceFingerprint: `fp-${date}` }))
    expect(await upsertObservations(db, rows)).toEqual({ inserted: 3, duplicates: 0 })
    expect(await upsertObservations(db, rows)).toEqual({ inserted: 0, duplicates: 3 })
    const more = [...rows, { ...rows[0]!, effectiveDate: '2025-04-30', sourceFingerprint: 'fp-2025-04-30' }]
    expect(await upsertObservations(db, more)).toEqual({ inserted: 1, duplicates: 3 })
    // Same fingerprint from another source kind is a different record.
    expect(await upsertObservations(db, [{ ...rows[0]!, sourceKind: 'statement' }])).toEqual({ inserted: 1, duplicates: 0 })
    expect(await observationsForRange(db, ['a1'], '2025-01-01', '2025-12-31')).toHaveLength(5)
  })

  it('keeps close revisions append-only and content-addressed', async () => {
    const db = client.db
    const base = { month: '2025-01', policyVersion: 'p1', inputs: { observations: ['x'] }, results: { net: 1 }, reason: 'Monthly close' }
    const first = await insertCloseRevision(db, base)
    expect(first.revisionNo).toBe(1)
    expect((await insertCloseRevision(db, base)).id).toBe(first.id)
    const second = await insertCloseRevision(db, { ...base, results: { net: 2 }, reason: 'Correction' })
    expect(second).toMatchObject({ revisionNo: 2, supersedes: first.id })
    const [latest] = await latestRevisions(db, ['2025-01'])
    expect(latest!.id).toBe(second.id)
    await expect(db.execute(sql`delete from close_revision`)).rejects.toThrow()
  })
})

describe('demo dataset', () => {
  it('is identical on every build', () => {
    expect(datasetHash(buildDemoDataset())).toBe(datasetHash(buildDemoDataset()))
  })

  const basePath = fileURLToPath(new URL('../../../design/src/base.js', import.meta.url))
  it.skipIf(!existsSync(basePath))('matches the design persona in design/src/base.js', () => {
    const source = readFileSync(basePath, 'utf8')
    const context: { DATA?: { v: Record<string, number>, loan: number }[] } = {}
    runInNewContext(source.slice(0, source.indexOf('/* ═══ Formatting')) + ';this.DATA = DATA;', context)
    const persona = buildPersona()
    expect(persona.map(m => ({ v: m.v, loan: m.loan }))).toEqual(context.DATA!.map(m => ({ v: m.v, loan: m.loan })))
  })

  it('has unique ids per table', () => {
    const d = buildDemoDataset()
    for (const [name, rows] of Object.entries(d)) {
      if (name === 'persona' || name === 'movementTag') continue
      const ids = (rows as { id?: string }[]).map(r => r.id)
      expect(new Set(ids).size, name).toBe(ids.length)
    }
  })
})

describe('demo seed', () => {
  let client: Client
  let counts: Record<string, number>
  beforeAll(async () => {
    client = await createTestClient()
    await client.migrate()
    counts = await seedDemo(client.db)
  })
  afterAll(() => client.close())

  it('loads and is idempotent', async () => {
    expect(counts.observation).toBeGreaterThan(1000)
    expect(counts.close_revision).toBe(167) // 107 earlier months and 59 closed persona months, one of them revised
    const again = await seedDemo(client.db)
    expect(Object.values(again).reduce((a, b) => a + b, 0)).toBe(0)
  })

  it('reproduces the rev5 overview class totals at 2026-11', async () => {
    const totals = await demoClassTotals(client.db, '2026-11')
    const expected = { cash: 485100, broker: 2965000, company: 817800, p2p: 91300, physical: 81500, crypto: 1033300, liability: 156600 }
    for (const [key, value] of Object.entries(expected)) expect(Math.abs(totals[key]! - value), key).toBeLessThan(1)
  })

  it('serves the repo functions', async () => {
    const db = client.db
    const accounts = await listAccountsWithLatest(db, '2026-11')
    expect(accounts).toHaveLength(24)
    const isk = accounts.find(a => a.account.id === 'acc_isk')!
    expect(Number(isk.latest!.amount)).toBe(1728600)
    expect(accounts.find(a => a.account.id === 'acc_btc_wallet')!.mode).toBe('components')
    // Before the second company was founded it is not listed.
    expect((await listAccountsWithLatest(db, '2024-08')).map(a => a.account.id)).not.toContain('acc_konsult')

    const movements = await movementsForRange(db, ['acc_spending', 'acc_savings', 'acc_isk'], '2026-01-01', '2026-02-28')
    const inTransit = movements.filter(m => m.description === 'Fund purchase (in transit)')
    expect(inTransit.map(m => m.effectiveDate)).toEqual(['2026-01-31', '2026-02-02'])
    expect(inTransit.reduce((sum, m) => sum + Number(m.amount), 0)).toBe(0)

    const tags = await listTags(db)
    expect(tags.map(t => t.name)).toEqual(['Holiday 2025', 'Motorcycle'])
    const motorcycle = await movementsForRange(db, ['acc_spending'], '2026-01-01', '2026-11-30')
    const tagged = motorcycle.filter(m => m.tagIds.includes('tag_motorcycle'))
    expect(tagged.reduce((sum, m) => sum - Number(m.amount), 0)).toBe(23800 + 12400 + 5900)
    expect((await listMilestones(db)).find(m => m.planned)?.label).toBe('Motorcycle')

    const konsult = await companyStatement(db, 'ent_konsult', '2026-11', '2026-11')
    const equity = konsult.filter(l => l.basAccount.startsWith('20')).reduce((sum, l) => sum + Number(l.amount), 0)
    expect(equity).toBe(229000)
    const result = konsult.filter(l => Number(l.basAccount[0]) >= 3).reduce((sum, l) => sum + Number(l.amount), 0)
    expect(result).toBe(68000 - 46300)

    const assets = await assetsWithEvents(db, ['acc_rigs', 'acc_camera'])
    const rig = assets.find(a => a.id === 'asset_rtx3080')!
    expect(rig.events.map(e => e.kind)).toEqual(['buy', 'sale', 'comps', 'comps', 'comps', 'valuation'])
    expect(assets.find(a => a.id === 'asset_lens')!.events.map(e => e.kind)).toEqual(['buy', 'write_off', 'insurance_claim', 'insurance_payout'])

    const revisions = await latestRevisions(db, ['2026-03', '2026-10', '2026-11'])
    expect(revisions.map(r => [r.month, r.revisionNo])).toEqual([['2026-03-01', 2], ['2026-10-01', 1]])
  })
})
