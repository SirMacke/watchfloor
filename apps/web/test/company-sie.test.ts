import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { companyStatement, createTestClient, type Client } from '@watchfloor/db'
import type { CompanyDetail } from '../shared/types/dashboard'
import type { CreatedResponse, EntryContext, ImportPreview, ImportResult } from '../shared/types/write'
import { accountDetail } from '../server/services/details'
import { buildModel } from '../server/services/model'
import { WriteError } from '../server/write/errors'
import { matchRoute } from '../server/write/routes'
import { firstYear, secondYear, sieFile } from './sie-fixture'

// Synthetic company books: two fiscal years built in sie-fixture.ts. The second year's file carries the first year
// as `#RAR -1` with #IB/#UB/#RES only, as accounting programs export the comparison year.
let client: Client
let clock = Date.parse('2026-01-10T09:00:00Z')
const now = () => new Date(clock += 60_000)

async function ok<T>(method: string, path: string, body?: unknown): Promise<T> {
  const route = matchRoute(method, path)
  if (!route) throw new Error(`no route ${method} ${path}`)
  try {
    const result = await route.handler({ db: client.db, actor: 'dev', params: route.params, body: JSON.parse(JSON.stringify(body ?? null)) ?? undefined, query: {}, now })
    return JSON.parse(JSON.stringify(result)) as T
  } catch (error) {
    if (error instanceof WriteError) throw new Error(`${method} ${path} → ${error.status} ${JSON.stringify(error.body)}`)
    throw error
  }
}
const b64 = (text: string) => Buffer.from(text, 'latin1').toString('base64')

beforeAll(async () => {
  client = await createTestClient()
  await client.migrate()
}, 120_000)
afterAll(() => client?.close())

const Y1 = firstYear(2024)
const Y2 = secondYear(2025, Y1)
const PNL = new Set(['revenue', 'goods', 'otherExternal', 'personnel', 'depreciation', 'financial', 'tax'])
const n = (value: unknown) => Number(value)

async function importSie(content: string, sie: Record<string, unknown>) {
  const request = { fileName: 'books.se', content: b64(content), parser: 'sie4', sie }
  const preview = await ok<ImportPreview>('POST', '/api/imports/preview', request)
  const result = await ok<ImportResult>('POST', '/api/imports', { ...request, token: preview.token })
  return { preview, result }
}

function expectIdentity(detail: CompanyDetail, yearResult: number) {
  const months = detail.results.reduce((total, r) => total + n(r.result), 0)
  expect(months).toBeCloseTo(yearResult, 2)
  expect(n(detail.resultYtd)).toBeCloseTo(yearResult, 2)
  const step = (label: string) => n(detail.bridge.year.find(s => s.label === label)!.amount)
  expect(step('Result')).toBeCloseTo(yearResult, 2)
  // opening + paid in + result + dividends (a negative step) = closing
  expect(step('Opening') + step('Paid in') + step('Result') + step('Dividends')).toBeCloseTo(step('Closing'), 2)
  const life = detail.bridge.life
  expect(life.slice(0, -1).reduce((t, s) => t + n(s.amount), 0)).toBeCloseTo(n(life.at(-1)!.amount), 2)
}

describe('SIE company books: prior-year block and monthly results', () => {
  let person = ''
  let account = ''
  let decemberLines: { basAccount: string, amount: string, section: string }[] = []

  it('year 1: monthly results (goods, financial items, appropriations, tax) add up to the year', async () => {
    person = (await ok<CreatedResponse>('POST', '/api/entities', { name: 'Test Person', kind: 'person' })).id
    account = (await ok<CreatedResponse>('POST', '/api/accounts', {
      name: 'Example Trading AB', type: 'company_equity', holderId: person, institutionName: 'Example Trading AB', reportingClass: 'company',
      liquidityTier: 'illiquid', freshnessDays: 62, openedOn: '2024-01-01', mode: 'total', currencies: ['SEK'],
    })).id
    await importSie(sieFile(Y1), { holderId: person, accountId: account })
    const model = await buildModel(client, new Date('2025-01-10T12:00:00Z'))
    const detail = accountDetail(model, account) as CompanyDetail
    expect(detail.year).toBe(2024)
    expect(detail.results).toHaveLength(12)
    expectIdentity(detail, 69_000)
    // December alone: sales 11 200 − goods 3 000 − rent 1 500 + interest 200 − appropriation 2 000 − tax 3 000.
    expect(n(detail.results.at(-1)!.result)).toBe(1900)
    expect(n(detail.bridge.year[0]!.amount)).toBe(25_000)
    const company = (await ok<EntryContext>('GET', '/api/entry/context')).entities.find(e => e.name === 'Example Trading AB')!
    decemberLines = (await companyStatement(client.db, company.id, '2024-12', '2024-12'))
      .map(l => ({ basAccount: l.basAccount, amount: l.amount, section: l.section })).sort((a, b) => a.basAccount.localeCompare(b.basAccount))
    expect(decemberLines.filter(l => PNL.has(l.section)).reduce((t, l) => t + n(l.amount), 0)).toBe(1900)
  }, 60_000)

  it('year 2 with a #RAR -1 block: the prior year is not written onto its December', async () => {
    const { preview, result } = await importSie(sieFile(Y2, Y1, { generated: '20250415' }), { holderId: person, accountId: account })
    expect(preview.dateRange).toEqual({ from: '2025-01-01', to: '2025-12-31' })
    expect(preview.months!.map(m => m.month)).toEqual(Array.from({ length: 12 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}`))
    expect(preview.warnings.map(w => w.code)).toContain('year-balances-skipped')
    expect(result.updated.statementLines).toBe(0)
    const company = (await ok<EntryContext>('GET', '/api/entry/context')).entities.find(e => e.name === 'Example Trading AB')!
    const december = (await companyStatement(client.db, company.id, '2024-12', '2024-12'))
      .map(l => ({ basAccount: l.basAccount, amount: l.amount, section: l.section })).sort((a, b) => a.basAccount.localeCompare(b.basAccount))
    expect(december).toEqual(decemberLines)
  }, 60_000)

  it('year 2: months add up to the year; the undisposed prior result stays in equity', async () => {
    // Built now: statements count as evidence only once recorded (the import's real time) before the input cutoff.
    const model = await buildModel(client, new Date())
    const detail = accountDetail(model, account) as CompanyDetail
    expect(detail.year).toBe(2025)
    expect(detail.results).toHaveLength(12)
    expectIdentity(detail, 12_000)
    // Opening = closing equity of year 1 (share capital 25 000 + result 69 000), and January still holds the prior
    // result on 2099 before its disposition in March.
    expect(n(detail.bridge.year[0]!.amount)).toBe(94_000)
    expect(n(detail.bridge.year.at(-1)!.amount)).toBe(106_000)
    const book = detail.statements.balance.find(r => r.label === 'Book equity')!
    expect(book.values.map(n).slice(0, 3)).toEqual([98_000, 102_000, 106_000])
    expect(n(model.accountValuation('2025-01', account)!.value)).toBe(98_000)
  }, 60_000)

  it('a file with only year balances stores the year-end balance sheet, never the year as one month of P&L', async () => {
    const { preview } = await importSie(sieFile(Y1, undefined, { vouchers: false }), { holderId: person, companyName: 'Example Dormant AB' })
    expect(preview.months!.map(m => m.month)).toEqual(['2024-12'])
    const company = (await ok<EntryContext>('GET', '/api/entry/context')).entities.find(e => e.name === 'Example Dormant AB')!
    const lines = await companyStatement(client.db, company.id, '2024-01', '2024-12')
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.filter(l => PNL.has(l.section))).toEqual([])
    expect(lines.filter(l => l.basAccount.startsWith('20')).reduce((t, l) => t + n(l.amount), 0)).toBe(94_000)
  }, 60_000)
})
