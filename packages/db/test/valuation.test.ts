import { valueMonth } from '@watchfloor/domain'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  OWNERSHIP_FROM_START, commitImport, createTestClient, entryContext, getAccount, loadValuationData, reportingOwners, setOwnership, type Client,
} from '../src'
import * as s from '../src/schema'

// loadValuationData → engine for the two inputs that are not plain observations: a company account linked to its
// company (book equity × ownership from monthly statements) and a jointly owned register asset. All synthetic.
const POLICY = { version: 'test', baseCurrency: 'SEK', timezone: 'Europe/Stockholm' }
const CUTOFF = '2026-12-31T00:00:00Z'

let client: Client
beforeAll(async () => {
  client = await createTestClient()
  await client.migrate()
  const db = client.db
  await db.insert(s.person).values([{ id: 'p_me', name: 'Test Person' }, { id: 'p_co', name: 'Test Co-owner' }])
  await db.insert(s.entity).values([
    { id: 'e_me', name: 'Test Person', kind: 'person', personId: 'p_me' },
    { id: 'e_co', name: 'Test Co-owner', kind: 'person', personId: 'p_co' },
    { id: 'e_firm', name: 'Test Firma AB', kind: 'company' },
  ])
  await db.insert(s.institution).values([{ id: 'i_books', name: 'Test books' }, { id: 'i_reg', name: 'Test register' }])
  await db.insert(s.ownershipInterest).values({ id: 'own_firm', holderEntityId: 'e_me', entityId: 'e_firm', share: '0.6', effectiveFrom: '2026-01-01' })
  // The account's name differs from the company's: the explicit link decides, not name matching.
  await db.insert(s.account).values([
    { id: 'a_firm', name: 'Shares in my company', slug: 'shares-in-my-company', type: 'company_equity', holderEntityId: 'e_me', institutionId: 'i_books',
      reportingClass: 'company', liquidityTier: 'illiquid', freshnessDays: 62, openedOn: '2026-01-01', companyEntityId: 'e_firm' },
    { id: 'a_kit', name: 'Kit', slug: 'kit', type: 'physical_register', holderEntityId: 'e_me', institutionId: 'i_reg',
      reportingClass: 'physical', liquidityTier: 'months', freshnessDays: 30, openedOn: '2026-01-10' },
  ])
  const line = (month: string, bas: string, section: string, amount: number) => ({ companyEntityId: 'e_firm', periodMonth: `${month}-01`,
    basAccount: bas, label: bas, section, amount: String(amount), unit: 'SEK', complete: true })
  await db.insert(s.companyStatementLine).values([
    // January: capital 25 000, result 4 000. February: contribution 10 000, result 1 000, dividend 2 000 paid.
    line('2026-01', '2081', 'shareCapital', 25000), line('2026-01', '2099', 'currentYearResult', 4000),
    line('2026-01', '3010', 'revenue', 9000), line('2026-01', '5010', 'otherExternal', -5000), line('2026-01', '1930', 'cashAndBank', 29000),
    line('2026-02', '2081', 'shareCapital', 25000), line('2026-02', '2093', 'shareholderContributions', 10000),
    line('2026-02', '2091', 'retainedEarnings', -2000), line('2026-02', '2099', 'currentYearResult', 5000),
    line('2026-02', '3010', 'revenue', 3000), line('2026-02', '5010', 'otherExternal', -2000), line('2026-02', '1930', 'cashAndBank', 38000),
  ])
  await db.insert(s.shareholderContribution).values({ id: 'c1', companyEntityId: 'e_firm', holderEntityId: 'e_me', effectiveDate: '2026-02-14',
    conditional: true, amount: '10000', unit: 'SEK' })
  await db.insert(s.asset).values({ id: 'as_rig', accountId: 'a_kit', name: 'Rig', quantity: '2', cost: '20000', unit: 'SEK',
    purchaseDate: '2026-01-10', depreciationRule: { method: 'comps', unitsPerRig: 4 } })
  await db.insert(s.ownershipInterest).values([
    { id: 'own_rig_me', holderEntityId: 'e_me', assetId: 'as_rig', share: '0.5', effectiveFrom: '2026-01-10' },
    { id: 'own_rig_co', holderEntityId: 'e_co', assetId: 'as_rig', share: '0.5', effectiveFrom: '2026-01-10' },
  ])
  await db.insert(s.assetEvent).values([
    { id: 'ev_buy', assetId: 'as_rig', effectiveDate: '2026-01-10', kind: 'buy', quantity: '2', amount: '20000' },
    { id: 'ev_comps', assetId: 'as_rig', effectiveDate: '2026-02-15', kind: 'comps', quantity: '1', amount: '2000' },
    { id: 'ev_sale', assetId: 'as_rig', effectiveDate: '2026-03-05', kind: 'sale', quantity: '1', amount: '9000', carryingAmount: '8000' },
    { id: 'ev_val', assetId: 'as_rig', effectiveDate: '2026-04-20', kind: 'valuation', amount: '7000' },
  ])
})
afterAll(() => client?.close())

const value = (data: Awaited<ReturnType<typeof loadValuationData>>, month: string, accountId: string) => {
  const ownerIds = reportingOwners(data)
  const valued = valueMonth({ month, inputCutoff: CUTOFF, data, policy: { ...POLICY, ...(ownerIds ? { ownerIds } : {}) } })
  return valued.accounts.find(a => a.accountId === accountId)!
}

describe('company accounts', () => {
  it('are valued at book equity × ownership from the statements of the linked company', async () => {
    const data = await loadValuationData(client.db)
    expect(data.accounts.find(a => a.id === 'a_firm')!.companyEntityId).toBe('e_firm')
    const jan = value(data, '2026-01', 'a_firm')
    expect(jan.value).toBe('17400') // 29 000 × 0.6
    expect(jan.provenance.statementIds).toEqual(['stmt:e_firm:2026-01'])
    const feb = value(data, '2026-02', 'a_firm')
    expect(feb.value).toBe('22800') // 38 000 × 0.6
    expect(feb.issues.map(i => i.kind)).not.toContain('equityBridgeMismatch')
  })

  it('bridges each month from the previous closing', async () => {
    const statements = (await loadValuationData(client.db)).companyStatements!
    expect(statements.map(st => [st.month, st.effectiveDate, st.sourceKind])).toEqual([['2026-01', '2026-01-31', 'statement'], ['2026-02', '2026-02-28', 'statement']])
    expect(statements[0]!.equity).toEqual({ opening: '0', result: '4000', otherChanges: '25000', closing: '29000' })
    expect(statements[1]!.equity).toMatchObject({ opening: '29000', result: '1000', closing: '38000', otherChanges: '-2000' })
    expect(statements[1]!.equity.contributions).toEqual([{ id: 'c1', amount: '10000', conditional: true, effectiveDate: '2026-02-14' }])
    expect(statements[1]!.lines.find(l => l.accountCode === '5010')).toMatchObject({ section: 'otherExternalCosts', statement: 'profitAndLoss' })
  })

  it('are linked by an import that stores a company statement with the account equity', async () => {
    const db = client.db
    await db.insert(s.entity).values({ id: 'e_other', name: 'Other AB', kind: 'company' })
    await db.insert(s.account).values({ id: 'a_new', name: 'New company account', slug: 'new-company-account', type: 'company_equity', holderEntityId: 'e_me',
      institutionId: 'i_books', reportingClass: 'company', liquidityTier: 'illiquid', freshnessDays: 62, openedOn: '2026-01-01' })
    const commit = (companyEntityId: string, accountId: string, checksum: string) => commitImport(db, { checksum, parser: 'sie4', parserVersion: '1',
      observations: [{ accountId, scope: 'account_total', effectiveDate: '2026-03-31', amount: '100', unit: 'SEK', sourceKind: 'import',
        sourceFingerprint: `fp-${checksum}` }],
      statement: { companyEntityId, lines: [{ companyEntityId, periodMonth: '2026-03-01', basAccount: '2081', label: 'Share capital',
        section: 'shareCapital', amount: '100', unit: 'SEK', complete: true }] } })
    await commit('e_other', 'a_new', 'x1')
    expect((await getAccount(db, 'a_new'))!.companyEntityId).toBe('e_other')
    // An existing link is never moved by an import.
    await commit('e_other', 'a_firm', 'x2')
    expect((await getAccount(db, 'a_firm'))!.companyEntityId).toBe('e_firm')
  })

  it('setOwnership: a first share covers the whole history, a change corrects it in place, and a company never exceeds 100 %', async () => {
    const db = client.db
    const today = '2026-12-01'
    // e_other (linked to a_new above) has no interest yet: the holder owns all of its 100 equity.
    expect(value(await loadValuationData(db), '2026-03', 'a_new').value).toBe('100')
    const first = await setOwnership(db, { holderEntityId: 'e_me', entityId: 'e_other', share: '0.4', today })
    expect(first).toMatchObject({ exceeded: false, changed: true })
    const [row] = await db.select().from(s.ownershipInterest).where(eq(s.ownershipInterest.entityId, 'e_other'))
    expect(row).toMatchObject({ holderEntityId: 'e_me', effectiveFrom: OWNERSHIP_FROM_START, effectiveTo: null })
    expect(value(await loadValuationData(db), '2026-03', 'a_new').value).toBe('40')

    expect(await setOwnership(db, { holderEntityId: 'e_me', entityId: 'e_other', share: '0.4', today })).toMatchObject({ id: row!.id, changed: false })
    expect(await setOwnership(db, { holderEntityId: 'e_me', entityId: 'e_other', share: '0.25', today })).toMatchObject({ id: row!.id, changed: true })
    expect(await db.select().from(s.ownershipInterest).where(eq(s.ownershipInterest.entityId, 'e_other'))).toHaveLength(1)
    expect(value(await loadValuationData(db), '2026-03', 'a_new').value).toBe('25')

    expect(await setOwnership(db, { holderEntityId: 'e_co', entityId: 'e_other', share: '0.75', today })).toMatchObject({ exceeded: false })
    expect(await setOwnership(db, { holderEntityId: 'e_co', entityId: 'e_other', share: '0.76', today })).toEqual({ exceeded: true })
    expect(await setOwnership(db, { holderEntityId: 'e_me', entityId: 'e_other', share: '0.3', today })).toEqual({ exceeded: true })
    expect(value(await loadValuationData(db), '2026-03', 'a_new').value).toBe('25')

    // A dated interest (as seeded) keeps its start: only the share changes.
    await setOwnership(db, { holderEntityId: 'e_me', entityId: 'e_firm', share: '0.5', today })
    expect((await db.select().from(s.ownershipInterest).where(eq(s.ownershipInterest.id, 'own_firm')))[0]).toMatchObject({ share: '0.5000000000', effectiveFrom: '2026-01-01' })
    expect(value(await loadValuationData(db), '2026-01', 'a_firm').value).toBe('14500') // 29 000 × 0.5
    const context = await entryContext(db, today)
    expect(context.ownership.map(o => [o.holderEntityId, o.entityId, Number(o.share)]).sort()).toEqual([
      ['e_co', 'e_other', 0.75], ['e_me', 'e_firm', 0.5], ['e_me', 'e_other', 0.25],
    ])
  })

  it('cannot link a non-company account', async () => {
    await expect(client.db.insert(s.account).values({ id: 'a_bad', name: 'Bad link', slug: 'bad-link', type: 'current', holderEntityId: 'e_me',
      institutionId: 'i_books', reportingClass: 'cash', liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2026-01-01',
      companyEntityId: 'e_firm' })).rejects.toThrow()
  })
})

describe('physical accounts', () => {
  it('are valued from the register, counting only the household share', async () => {
    const data = await loadValuationData(client.db)
    expect(reportingOwners(data)).toEqual(['e_me'])
    expect(data.assets).toEqual([{ id: 'as_rig', holderId: 'e_me', name: 'Rig', currency: 'SEK', accountId: 'a_kit' }])
    // January: carried at cost (no mark yet), half of 20 000.
    expect(value(data, '2026-01', 'a_kit').value).toBe('10000')
    // February: comps per component × 4 components per rig = 8 000 a rig, two rigs, half owned.
    const feb = value(data, '2026-02', 'a_kit')
    expect(feb.value).toBe('8000')
    expect(feb.components.map(c => c.kind)).toEqual(['asset'])
    // March: one rig sold; April: the whole-lot valuation of 7 000 is for the one rig left.
    expect(value(data, '2026-03', 'a_kit').value).toBe('4000')
    expect(value(data, '2026-04', 'a_kit').value).toBe('3500')
  })

  it('maps register events to engine events with unit values', async () => {
    const { assetEvents } = await loadValuationData(client.db)
    expect(assetEvents!.map(e => e.kind)).toEqual(['buy', 'comps', 'disposal', 'valuation'])
    expect(assetEvents!.find(e => e.kind === 'comps')).toMatchObject({ unitValues: ['8000'] })
    expect(assetEvents!.find(e => e.kind === 'valuation')).toMatchObject({ unitValue: '7000' })
  })
})
