import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, schema, type Client } from '@watchfloor/db'
import type { CreatedResponse, EntryContext, OwnRulesResponse } from '../shared/types/write'
import type { CryptoDetail } from '../shared/types/dashboard'
import { cashflow } from '../server/services/dashboard'
import { accountDetail } from '../server/services/details'
import { flowSummary } from '../server/services/flows'
import { buildModel } from '../server/services/model'
import { textPattern } from '../server/services/rules'
import { harness } from './harness'

// Cash flow coverage of savings-only accounts (D-0032) and the instance's own categorisation rules (D-0033), on
// in-memory PGlite with synthetic accounts and merchants.
let client: Client
const { call, ok } = harness(() => client)
const BUILT = new Date('2025-04-15T12:00:00Z')
const model = () => buildModel(client, BUILT)

let spending = '', savings = '', p2p = '', broker = ''
let n = 0
const move = (accountId: string, date: string, amount: string, description: string, flowType: 'spending' | 'income' | 'transfer' = 'spending', unit = 'SEK') =>
  client.db.insert(schema.movement).values({
    accountId, effectiveDate: date, amount, unit, flowType, description, classification: 'import', sourceKind: 'import',
    sourceFingerprint: `test-${n += 1}`,
  })

beforeAll(async () => {
  client = createClient({ memory: true })
  await client.migrate()
  const person = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
  const account = async (name: string, extra: Record<string, unknown> = {}) => (await ok<CreatedResponse>('POST', '/api/accounts', {
    name, type: 'current', holderId: person, institutionName: 'Example Bank', reportingClass: 'cash', liquidityTier: 'immediate',
    freshnessDays: 45, openedOn: '2024-12-01', mode: 'total', currencies: ['SEK'], ...extra,
  })).id
  spending = await account('Example Spending')
  savings = await account('Example Savings', { type: 'savings', savingsOnly: true })
  p2p = await account('Example Loans', { reportingClass: 'p2p', type: 'p2p_loan_book', liquidityTier: 'months' })
  broker = await account('Example Broker', { reportingClass: 'broker', type: 'isk', liquidityTier: 'days' })
  // Only the spending account has a statement; the others have no rows and no statement at all.
  await client.db.insert(schema.coverageInterval).values({ accountId: spending, from: '2025-01-01', to: '2025-03-31', complete: true, evidence: 'test' })
  for (const month of ['01', '02', '03']) {
    await move(spending, `2025-${month}-25`, '30000', 'Lön Exempel AB', 'income')
    await move(spending, `2025-${month}-05`, '-250', `Swish till Exempel Klubb ${month}`)
    await move(spending, `2025-${month}-12`, '-120', `BG 1234-56${month} EXEMPELBUTIK`)
  }
  await move(p2p, '2025-02-10', '-99', 'Exempel avgift')
}, 120_000)
afterAll(() => client?.close())

describe('savings-only accounts (D-0032)', () => {
  it('a savings-only account without statements, P2P and broker accounts leave a month complete', async () => {
    const flows = flowSummary(await model())
    const march = flows.months.find(m => m.month === '2025-03')!
    expect(march).toMatchObject({ partial: false, coverage: { required: [spending], missing: [] } })
    expect(march.coverage.required).not.toContain(p2p)
    expect(march.coverage.required).not.toContain(broker)
    expect(march.spending?.toNumber()).toBe(370)
  })

  it('a savings account used for payments needs its statement', async () => {
    await ok('PATCH', `/api/accounts/${savings}`, { savingsOnly: false })
    const march = flowSummary(await model()).months.find(m => m.month === '2025-03')!
    expect(march).toMatchObject({ partial: true, coverage: { missing: [savings] } })
    await ok('PATCH', `/api/accounts/${savings}`, { savingsOnly: true })
    const context = await ok<EntryContext>('GET', '/api/entry/context')
    expect(context.accounts.find(a => a.id === savings)?.savingsOnly).toBe(true)
  })

  it('only a cash account can be savings only, and it is dropped when the account leaves cash', async () => {
    expect((await call('PATCH', `/api/accounts/${p2p}`, { savingsOnly: true })).status).toBe(400)
    const other = (await ok<CreatedResponse>('POST', '/api/accounts', {
      name: 'Example Moved', type: 'savings', holderId: (await ok<EntryContext>('GET', '/api/entry/context')).entities[0]!.id,
      institutionName: 'Example Bank', reportingClass: 'cash', liquidityTier: 'immediate', freshnessDays: 45, openedOn: '2024-12-01',
      mode: 'total', currencies: ['SEK'], savingsOnly: true,
    })).id
    await ok('PATCH', `/api/accounts/${other}`, { reportingClass: 'p2p' })
    expect((await ok<EntryContext>('GET', '/api/entry/context')).accounts.find(a => a.id === other)?.savingsOnly).toBe(false)
  })
})

describe('own categorisation rules (D-0033)', () => {
  it('lists unclassified imported spending by text, numbers as *', async () => {
    expect(textPattern('BG 1234-5601 EXEMPELBUTIK')).toBe('bg * * exempelbutik')
    expect(textPattern('2025-01-05 12345')).toBe('')
    const page = cashflow(await model())
    expect(page.unclassified.map(u => [u.pattern, u.count, u.total])).toEqual([
      ['swish till exempel klubb *', 3, '750'], ['bg * * exempelbutik', 3, '360'],
    ])
    expect(page.unclassified[0]).toMatchObject({ text: 'Swish till Exempel Klubb 03', last: '2025-03-05' })
    expect(page.rules).toEqual([])
  })

  it('a rule recategorises on read, before the built-in rules; edits and deletes take effect', async () => {
    const rule = (await ok<CreatedResponse>('POST', '/api/rules', { match: 'Swish till Exempel Klubb', category: 'leisure' })).id
    let page = cashflow(await model())
    expect(page.rules).toEqual([{ id: rule, match: 'swish till exempel klubb', category: 'leisure', flow: null, enabled: true, matched: 3 }])
    expect(page.unclassified.map(u => u.pattern)).toEqual(['bg * * exempelbutik'])
    expect(page.categories.find(c => c.label === 'Leisure')?.monthly).toBe('250')

    await ok('PATCH', `/api/rules/${rule}`, { flow: 'transfer' })
    page = cashflow(await model())
    expect(page.rules[0]).toMatchObject({ category: null, flow: 'transfer', matched: 3 })
    expect(flowSummary(await model()).months.find(m => m.month === '2025-03')!.spending?.toNumber()).toBe(120)

    // The pattern from the list categorises a text with changing numbers.
    const shop = (await ok<CreatedResponse>('POST', '/api/rules', { match: 'bg * * exempelbutik', category: 'shopping' })).id
    page = cashflow(await model())
    expect(page.unclassified).toEqual([])
    expect(page.rules.map(r => [r.id, r.matched])).toEqual([[rule, 3], [shop, 3]])
    expect((await ok<OwnRulesResponse>('GET', '/api/rules')).rules.map(r => r.match)).toEqual(['swish till exempel klubb', 'bg * * exempelbutik'])

    await ok('PATCH', `/api/rules/${shop}`, { enabled: false })
    expect(cashflow(await model()).unclassified.map(u => u.pattern)).toEqual(['bg * * exempelbutik'])
    await ok('DELETE', `/api/rules/${shop}`)
    await ok('DELETE', `/api/rules/${rule}`)
    expect(cashflow(await model()).rules).toEqual([])
    expect(cashflow(await model()).unclassified).toHaveLength(2)
  })

  it('refuses a rule without words, with both or neither target, or an unknown category', async () => {
    const status = async (body: Record<string, unknown>) => (await call('POST', '/api/rules', body)).status
    expect(await status({ match: ' * ', category: 'shopping' })).toBe(400)
    expect(await status({ match: 'exempel', category: 'shopping', flow: 'transfer' })).toBe(400)
    expect(await status({ match: 'exempel' })).toBe(400)
    expect(await status({ match: 'exempel', category: 'unclassified' })).toBe(400)
    expect(await status({ match: 'exempel', category: 'shopping', note: 'x' })).toBe(400)
    expect((await call('PATCH', '/api/rules/missing', { enabled: false })).status).toBe(404)
    expect((await call('DELETE', '/api/rules/missing')).status).toBe(404)
  })
})

describe('amounts in another currency', () => {
  it('converts salary and P2P withdrawals as income is converted, and leaves out a salary without a rate', async () => {
    await client.db.insert(schema.fxRate).values({ base: 'EUR', quote: 'SEK', effectiveDate: '2024-12-31', provider: 'riksbank', rate: '11', recordedAt: '2025-01-01T00:00:00Z' })
    await move(spending, '2025-01-26', '1000', 'Lön Exempel GmbH', 'income', 'EUR')
    await move(spending, '2025-02-26', '500', 'Lön Exempel Inc', 'income', 'USD')
    await move(p2p, '2025-03-10', '-100', 'Uttag', 'transfer', 'EUR')
    const flows = flowSummary(await model())
    const [january, february] = ['2025-01', '2025-02'].map(month => flows.months.find(m => m.month === month)!)
    expect([january!.income.toNumber(), january!.salary.toNumber(), january!.other.toNumber()]).toEqual([41000, 41000, 0])
    // No USD rate: income leaves the row out and the month's spending is unknown. Salary leaves it out too.
    expect([february!.income.toNumber(), february!.salary.toNumber(), february!.spending]).toEqual([30000, 30000, null])
    expect(flows.p2pWindDown.times(flows.window.length).toNumber()).toBe(1100)
  })

  it('a crypto cost is converted, and unknown once money without a rate has moved', async () => {
    const holderId = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Holder', kind: 'person' })).id
    const wallet = (await ok<CreatedResponse>('POST', '/api/accounts', {
      name: 'Example Wallet', type: 'crypto_wallet', holderId, institutionName: 'Example Wallets', reportingClass: 'crypto', liquidityTier: 'days',
      freshnessDays: 45, openedOn: '2024-12-01', mode: 'components', currencies: ['SEK'],
    })).id
    const value = (month: string, price: string) => ok('POST', `/api/accounts/${wallet}/values`, { month,
      holdings: [{ symbol: 'tbtc', name: 'Test coin', kind: 'token', quantity: '0.1', price, priceCurrency: 'SEK' }] })
    await value('2025-01', '100000')
    await value('2026-01', '400000')
    // Values typed in the test carry the harness clock (February 2026), so the page is built after that.
    const unrealised = async () => (accountDetail(await buildModel(client, new Date('2026-02-15T12:00:00Z')), wallet) as CryptoDetail).unrealised
    await move(wallet, '2025-02-15', '2000', 'Deposit', 'transfer', 'EUR')
    // Coins worth 40 000 SEK against an opening value of 10 000 and 22 000 moved in.
    expect(await unrealised()).toBe('8000')
    await move(wallet, '2025-02-16', '500', 'Deposit', 'transfer', 'USD')
    expect(await unrealised()).toBeNull()
  })
})
