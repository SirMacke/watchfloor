import { buildPersona, buildPrelude, PRELUDE_MONTHS } from '@watchfloor/db'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type {
  BankDetail, BrokerDetail, CompanyDetail, CryptoDetail, P2PDetail, PhysicalDetail,
} from '../shared/types/dashboard'
import { simulate } from '../server/services/simulate'
import { closeDatabase, initDatabase } from '../server/services/db'
import {
  getAccountDetail, getAccounts, getCashflow, getData, getMeta, getOverview, getPlanning, getProjection,
} from '../server/services'
import { buildModel } from '../server/services/model'

// The read side on in-memory PGlite with the deterministic demo seed. Expected values are the ones
// the fixture-backed API served before (design rev5): the persona port in @watchfloor/db is the
// same dataset, and the numbers below were read from the old fixtures.
const sum = (values: (string | number | null)[]) => values.reduce<number>((total, value) => total + Number(value ?? 0), 0)
const near = (actual: string | number, expected: number, tolerance = 1) => expect(Math.abs(Number(actual) - expected)).toBeLessThanOrEqual(tolerance)
const KEYS = ['cash', 'broker', 'company', 'p2p', 'physical', 'crypto'] as const

// Read-model builds and closes over ~10k demo rows take seconds; more with parallel files or a real server.
vi.setConfig({ testTimeout: 60_000 })

beforeAll(async () => {
  process.env.WATCHFLOOR_DEMO = '1'
  delete process.env.WATCHFLOOR_NOW
  await initDatabase({ ephemeral: true, demo: true })
}, 120_000)
afterAll(() => closeDatabase())

describe('overview', () => {
  it('serves the earlier years from their backfilled closes', async () => {
    const overview = await getOverview()
    const prelude = buildPrelude()
    expect(prelude).toHaveLength(PRELUDE_MONTHS)
    expect([overview.history[0]!.year, overview.history[0]!.month]).toEqual([2013, 1])
    overview.history.slice(0, PRELUDE_MONTHS).forEach((month, index) => {
      const expected = prelude[index]!
      expect(`${month.year}-${String(month.month).padStart(2, '0')}`).toBe(expected.key)
      for (const key of KEYS) expect(Number(month.assets[key])).toBe(expected.v[key])
      expect(Number(month.debt)).toBe(expected.loan)
      expect(Number(month.net)).toBe(expected.net)
      expect(Number(month.net)).toBeGreaterThan(0)
      expect(month.state).toBe('backfill')
    })
  })

  it('serves the 60 persona month-ends with the previous fixture totals', async () => {
    const overview = await getOverview()
    const persona = buildPersona()
    expect(overview.history).toHaveLength(PRELUDE_MONTHS + 60)
    overview.history.slice(PRELUDE_MONTHS).forEach((month, index) => {
      const expected = persona[index]!
      expect([month.year, month.month]).toEqual([expected.y, expected.m + 1])
      for (const key of KEYS) near(month.assets[key], expected.v[key])
      near(month.debt, expected.loan)
      near(month.net, expected.net)
      expect(sum(Object.values(month.assets)) - Number(month.debt)).toBe(Number(month.net))
      expect(month.state).toBe(expected.state)
      expect(Boolean(month.revised)).toBe(expected.revised)
    })
    const gaps = overview.history.filter(month => month.gap).map(month => `${month.year}-${month.month}:${month.gap!.asset}`)
    expect(gaps).toEqual(['2022-3:p2p', '2022-4:p2p', '2026-7:broker'])
    expect(overview.history.find(m => m.gap?.asset === 'broker')!.gap!.source).toBe('Social trading · USD portfolio')
  })

  it('keeps the KPIs of the fixture overview', async () => {
    const { kpis } = await getOverview()
    expect(kpis.net).toBe('5317400')
    expect(kpis.cash).toBe('485100')
    expect(kpis.liquid).toBe('4483400')
    expect(kpis.monthChange).toBe('157000')
    expect(kpis.monthLabel).toBe('November')
    expect(kpis.yearChange).toBeCloseTo(0.2776990172285364, 12)
    expect(kpis.liquidShare).toBeCloseTo(0.8190354402630617, 12)
    expect(kpis.runwayMonths).toBeCloseTo(19.35882939807117, 9)
    expect(kpis.independence).toBeCloseTo(0.5908222222222222, 12)
    expect(kpis.independenceYear).toBe(2033)
  })

  it('projects the forecast and scenario range on the domain engine, as the fixture did', async () => {
    const overview = await getOverview()
    expect(overview.forecast).toHaveLength(24)
    expect(overview.forecast.every(month => month.state === 'plan')).toBe(true)
    expect(overview.forecast[0]!.net).toBe('5376100')
    expect(overview.forecast[11]!.net).toBe('5982000')
    expect(overview.forecast[23]!.net).toBe('6690600')
    expect(overview.forecast[23]!.assets).toEqual({ cash: '784000', broker: '3629300', company: '925800', p2p: '66100', physical: '111400', crypto: '1268200' })
    expect([overview.downside[0], overview.downside[23], overview.upside[0], overview.upside[23]]).toEqual(['5347300', '5976000', '5386200', '6988400'])
    for (const month of overview.forecast) expect(sum(Object.values(month.assets)) - Number(month.debt)).toBe(Number(month.net))
  })

  it('links milestones and tags', async () => {
    const overview = await getOverview()
    const motorcycle = overview.tags.find(tag => tag.id === 'motorcycle')!
    expect(motorcycle.entries.map(entry => [entry.month, entry.amount, Boolean(entry.planned)])).toEqual([
      ['2026-05', '23800', false], ['2026-06', '12400', false], ['2026-09', '5900', false], ['2027-05', '110000', true],
    ])
    expect(overview.milestones.find(m => m.label === 'Motorcycle licence')).toMatchObject({ month: '2026-05', tagId: 'motorcycle' })
    expect(overview.milestones.find(m => m.planned)).toMatchObject({ month: '2027-05', label: 'Motorcycle' })
    expect(overview.updatedAt).toBe('2026-11-27T14:32:00+01:00')
  })
})

describe('accounts', () => {
  it('lists the class totals of the fixture accounts page', async () => {
    const accounts = await getAccounts()
    const totals = Object.fromEntries(accounts.groups.map(group => [group.id, Number(group.total)]))
    expect(totals).toEqual({
      cash: 485100, brokerage: 2965000, companies: 817800, p2p: 91300, physical: 81500, crypto: 1033300, liabilities: -156600,
    })
    expect(accounts.total).toBe('5474000')
    expect(accounts.historyLabel).toBe('Dec 2025–Nov 2026')
    for (const group of accounts.groups) {
      expect(sum(group.accounts.map(row => row.history.at(-1)!))).toBe(Number(group.total))
      for (const row of group.accounts) expect(row.history).toHaveLength(12)
    }
  })

  it('every linked account has a detail whose value matches the list', async () => {
    const [overview, accounts] = await Promise.all([getOverview(), getAccounts()])
    const latest = overview.history.at(-1)!
    const ids = new Set(accounts.groups.flatMap(group => group.accounts).flatMap(row => row.href ? [row.href.split('/')[2]!.split('#')[0]!] : []))
    for (const id of ['bank', 'broker', 'company', 'crypto', 'p2p', 'physical']) expect(ids).toContain(id)
    for (const id of ids) expect((await getAccountDetail(id))?.id).toBe(id)
    for (const key of ['cash', 'crypto', 'p2p', 'physical'] as const) {
      const id = key === 'cash' ? 'bank' : key
      expect((await getAccountDetail(id))!.value).toBe(latest.assets[key])
    }
  })

  it('unknown account ids return null, including prototype keys', async () => {
    expect(await getAccountDetail('nope')).toBeNull()
    expect(await getAccountDetail('constructor')).toBeNull()
    expect(await getAccountDetail('__proto__')).toBeNull()
  })
})

describe('account details', () => {
  it('broker: ISK value, holdings that add up and the ISK tax estimate', async () => {
    const detail = await getAccountDetail('broker') as BrokerDetail
    expect(detail.kind).toBe('broker')
    expect(detail.title).toBe('Demo Broker · ISK')
    expect(detail.value).toBe('1728600')
    expect(detail.history).toHaveLength(PRELUDE_MONTHS + 60)
    near(sum(detail.holdings.map(h => h.value)), 1728600)
    expect(detail.holdings.find(h => h.name === 'Global Index Fund A')!.change).toBeCloseTo(0.482, 6)
    expect(detail.holdings.find(h => h.name === 'Demo Health Corp')!.currency).toBe('USD')
    expect(detail.tax!.label).toBe('ISK tax')
    near(detail.tax!.estimate, 13636.26)
    expect(detail.tax!.quarters.map(q => q.opening)).toEqual(['1426200', '1413400', '1621100', '1698300'])
    expect(detail.accountId).toBe('acc_isk')
  })

  it('broker: the tax estimate exists only where a schablon rule applies, under the right name', async () => {
    const kf = await getAccountDetail('acc_kf') as BrokerDetail
    expect(kf.tax).toMatchObject({ label: 'KF tax', allowance: '0' })
    expect(Number(kf.tax!.estimate)).toBeGreaterThan(0)
    // A plain brokerage account has no schablon tax: no block at all, rather than a tile of zeros.
    const plain = await getAccountDetail('acc_social') as BrokerDetail
    expect(plain.kind).toBe('broker')
    expect(plain.tax).toBeNull()
  })

  it('crypto: coins and locations add up to the class', async () => {
    const detail = await getAccountDetail('crypto') as CryptoDetail
    expect(detail.kind).toBe('crypto')
    expect(detail.value).toBe('1033300')
    expect(detail.holdings.map(h => [h.symbol, h.value])).toEqual([['BTC', '743976'], ['ETH', '289324']])
    near(sum(detail.locations.map(l => l.value)), 1033300)
    near(sum(detail.history.at(-1)!.values), 1033300)
  })

  it('p2p: loan book statement ties to the valued book', async () => {
    const detail = await getAccountDetail('p2p') as P2PDetail
    expect(detail.kind).toBe('p2p')
    expect(detail.value).toBe('91300')
    near(detail.balances.find(b => b.isTotal)!.total, 91300)
    expect(detail.states.map(s => s.value)).toEqual(['78069', '5900', '3700'])
    expect(detail.maturity.map(m => m.label)).toEqual(['≤3 months', '3–6 months', '6–12 months', '>12 months'])
    expect(detail.recovery.map(r => r.event)).toEqual(['Default', 'Recovered · cash', 'Unrecovered · written off'])
    expect(detail.interest).toHaveLength(12)
  })

  it('physical: the register values the class at its last review', async () => {
    const detail = await getAccountDetail('physical') as PhysicalDetail
    expect(detail.kind).toBe('physical')
    expect(detail.value).toBe('81500')
    expect(sum(detail.register.map(r => r.value))).toBe(81500)
    expect(detail.register.find(r => r.name === 'RTX 3080 rig')).toMatchObject({ qty: 1, share: 0.5, value: '24530', evidence: true })
    expect(detail.comps.median).toBe('3400')
    expect(detail.events.find(e => e.type === 'Sold')).toMatchObject({ amount: '41000', gain: '3000', carrying: '38000' })
  })

  it('bank: currency pockets add up to cash', async () => {
    const detail = await getAccountDetail('bank') as BankDetail
    expect(detail.kind).toBe('bank')
    expect(detail.value).toBe('485100')
    expect(detail.pockets.map(p => p.currency)).toEqual(['SEK', 'EUR', 'USD'])
    expect(sum(detail.pockets.map(p => p.sek))).toBe(485100)
    expect(detail.pockets.find(p => p.currency === 'EUR')!.native).toBe('8400.5')
    expect(detail.status.tone).toBe('action')
  })

  it('company: equity bridge from the monthly statements (natural signs)', async () => {
    const detail = await getAccountDetail('company') as CompanyDetail
    expect(detail.kind).toBe('company')
    expect(detail.title).toBe('Demo Konsult AB')
    expect(detail.value).toBe('229000')
    expect(detail.resultYtd).toBe('101000')
    expect(detail.bridge.year.map(step => step.amount)).toEqual(['58000', '70000', '101000', '0', '229000'])
    expect(sum(detail.bridge.life.filter(step => !step.total).map(step => step.amount))).toBe(229000)
    expect(detail.columns).toHaveLength(11)
    const november = detail.results.at(-1)!
    expect([november.revenue, november.costs, november.result]).toEqual(['68000', '46300', '21700'])
    // P&L rows keep the stored signs: expenses are negative and the rows add up to the result.
    const profit = Object.fromEntries(detail.statements.profit.map(row => [row.label, Number(row.values.at(-1))]))
    expect(profit.Expenses).toBe(-46300)
    expect(profit.Revenue + profit.Expenses).toBe(profit['Net result'])
  })
})

describe('cash flow', () => {
  it('reports the fixture savings rate and never shows a missing feed as low spending', async () => {
    const flow = await getCashflow()
    expect(flow.history).toHaveLength(24)
    expect(flow.period).toEqual(['Nov 2025', 'Oct 2026'])
    expect(flow.averages.rate).toBeCloseTo(0.5094616639477978, 9)
    near(flow.averages.income, 51083.33, 0.01)
    near(flow.averages.spending, 25058.33, 0.01)
    const february = flow.history.find(m => m.year === 2025 && m.month === 2)!
    expect(february).toMatchObject({ state: 'incomplete', spending: null, income: '47500', amortization: '2600' })
    expect(flow.tags.flatMap(tag => tag.entries).every(entry => !entry.planned)).toBe(true)
    expect(flow.categories[0]).toMatchObject({ label: 'Housing' })
  })
})

describe('planning and projection', () => {
  it('opens at the last close with the stored assumptions', async () => {
    const [plan, overview] = await Promise.all([getPlanning(), getOverview()])
    expect(plan!.opening).toMatchObject({ year: 2026, month: 10, state: 'closed', index: PRELUDE_MONTHS + 58 })
    expect(plan!.opening.net).toBe(overview.history.at(-2)!.net)
    expect(plan!.target).toBe('9000000')
    expect(plan!.partTime).toMatchObject({ index: PRELUDE_MONTHS + 73, factor: 0.8 })
    expect(plan!.events).toEqual([{ index: PRELUDE_MONTHS + 65, cash: '-110000', physical: '95000' }])
  })

  it('is deterministic and matches the fixture projection', async () => {
    const [first, second] = [await getProjection(), await getProjection()]
    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
    const plan = (await getPlanning())!
    const inputs = { ...plan.defaults, income: Number(plan.defaults.income), spending: Number(plan.defaults.spending) }
    expect(first!.base).toEqual(simulate(plan, inputs, 'base'))
    const reached = Object.fromEntries(Object.entries(first!).map(([kind, path]) => [kind, `${path.independence?.year}-${path.independence?.month}`]))
    expect(reached).toEqual({ base: '2032-7', part: '2033-7', low: '2037-10', high: '2031-6' })
    const fixtureEnd = { base: 21430637.50419036, part: 18828490.969673686, low: 13562757.618556704, high: 29349364.745903715 }
    for (const [kind, end] of Object.entries(fixtureEnd)) {
      expect(Math.abs(first![kind as keyof typeof fixtureEnd].rows.at(-1)!.net / end - 1)).toBeLessThan(1e-4)
    }
    // A rebuilt model from the same database gives the same overview forecast.
    const overview = await getOverview()
    expect((await getOverview()).forecast).toEqual(overview.forecast)
  })
})

describe('data and meta', () => {
  it('lines up coverage with the months and marks the gaps', async () => {
    const [data, meta] = await Promise.all([getData(), getMeta()])
    expect(meta).toEqual({ demo: true, currency: 'SEK', timezone: 'Europe/Stockholm' })
    expect(data.accounts).toHaveLength(23)
    expect(data.months).toHaveLength(PRELUDE_MONTHS + 60)
    for (const account of data.accounts) {
      expect(account.coverage).toHaveLength(data.months.length)
      expect(account.coverage.at(-1)).toBe('open')
    }
    const p2p = data.accounts.find(a => a.id === 'acc_p2p')!
    expect(p2p.coverage.slice(PRELUDE_MONTHS + 2, PRELUDE_MONTHS + 6)).toEqual(['backfill', 'unknown', 'unknown', 'backfill'])
    expect(data.accounts.find(a => a.name.startsWith('Social trading'))!.coverage[PRELUDE_MONTHS + 55]).toBe('incomplete')
    expect(data.sources.find(s => s.name === 'Demo Bank')).toMatchObject({ state: 'action', action: 'Log in' })
    expect(data.accounts.map(a => a.id)).toContain('acc_isk')
  })

  it('names the month to close next and the accounts that still lack a value for it', async () => {
    const { close, accounts, months } = await getData()
    // The demo is closed through October 2026 and observed in November: nothing is waiting, the open month is not offered.
    // The four closed accounts are not waited for.
    expect(close).toMatchObject({ month: null, latest: '2026-10', total: accounts.length - 4, valued: accounts.length - 4, missing: [] })
    expect(months.at(-1)).toEqual({ year: 2026, month: 11 })
    expect(close.valued + close.missing.length).toBe(close.total)
    for (const id of close.missing) expect(accounts.some(a => a.id === id)).toBe(true)
  })

  it('rebuilds the same read model from the same rows', async () => {
    const { useDatabase } = await import('../server/services/db')
    const client = await useDatabase()
    const at = new Date('2026-11-27T14:32:00+01:00')
    const [a, b] = [await buildModel(client, at), await buildModel(client, at)]
    expect(a.valuation('2026-11').totals).toEqual(b.valuation('2026-11').totals)
  })
})

// Physical accounts are valued from the asset register and company accounts from their linked company's statements,
// by the same mapping in the read model and in closes, so a close publishes what the detail pages show.
describe('closes and live values use the register and the company statements', () => {
  it('values a past month from the register and the books', async () => {
    const { useDatabase } = await import('../server/services/db')
    const { companyStatement } = await import('@watchfloor/db')
    const client = await useDatabase()
    const model = await buildModel(client, new Date('2026-11-27T14:32:00+01:00'))
    for (const id of ['acc_rigs', 'acc_camera', 'acc_resale']) {
      const valued = model.accountValuation('2026-06', id)!
      expect(valued.components.length, id).toBeGreaterThan(0)
      expect(valued.components.every(c => c.kind === 'asset'), id).toBe(true)
    }
    for (const [accountId, entityId] of [['acc_holding', 'ent_holding'], ['acc_konsult', 'ent_konsult']] as const) {
      const lines = await companyStatement(client.db, entityId, '2026-06', '2026-06')
      const equity = lines.filter(l => l.basAccount.startsWith('20')).reduce((total, l) => total + Number(l.amount), 0)
      expect(Number(model.accountValuation('2026-06', accountId)!.value), accountId).toBe(equity)
    }
  })

  it('publishes the detail pages\' physical and company values when the open month is closed', async () => {
    const { useDatabase } = await import('../server/services/db')
    const { allCloseRevisions } = await import('@watchfloor/db')
    const { closeMonthHandler } = await import('../server/write/close')
    const client = await useDatabase()
    const [physical, holding, konsult] = await Promise.all([
      getAccountDetail('physical'), getAccountDetail('acc_holding'), getAccountDetail('acc_konsult'),
    ])
    const result = await closeMonthHandler({ db: client.db, actor: 'test', params: {}, query: {}, body: { month: '2026-11' },
      now: () => new Date('2026-11-27T14:32:00+01:00') })
    expect(result).toMatchObject({ month: '2026-11', revision: 1 })
    const stored = (await allCloseRevisions(client.db)).filter(r => r.month.startsWith('2026-11')).at(-1)!
    const results = stored.results as { classes: Record<string, number>, valuation: { accounts: { accountId: string, value: string | null,
      components: { kind: string }[], provenance: { statementIds: string[] } }[] } }
    expect(results.classes.physical).toBe(81500)
    expect(results.classes.company).toBe(817800)
    expect(String(results.classes.physical)).toBe(physical!.value)
    const account = (id: string) => results.valuation.accounts.find(a => a.accountId === id)!
    expect(account('acc_rigs').components.every(c => c.kind === 'asset')).toBe(true)
    expect(account('acc_konsult').provenance.statementIds).toEqual(['stmt:ent_konsult:2026-11'])
    expect(Number(account('acc_holding').value)).toBe(Number(holding!.value))
    expect(Number(account('acc_konsult').value)).toBe(Number(konsult!.value))
    // The read model now shows the closed month with the same totals.
    const last = (await getOverview()).history.at(-1)!
    expect(last.state).toBe('closed')
    expect([last.assets.physical, last.assets.company]).toEqual(['81500', '817800'])
  })
})
